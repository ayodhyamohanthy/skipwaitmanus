// SEEKER-wait-backend (D-438, packet docs/plans/SEEKER-wait-expectation.md §4.1/§4.2/§7):
// the MySQL read side of the private first-visibility answer cohorts. Read-only by
// construction: this module selects ids, clocks, canonical people and exclusion facts
// only and never writes or returns names, emails, request text or domains.
import { and, eq, gte, inArray, lte } from "drizzle-orm";
import {
  COMPANY_RESPONSE_TIME_WINDOW_DAYS, type CompanyResponseTimeResponse,
} from "../shared/companyResponseTime";
import { companies, companyDomains, jobs, referralRequests, referralTransitionEvents, users } from "../drizzle/schema";
import { REFERRAL_DECISION_ACTIONS } from "../shared/referral";
import { isOutcomeCountsExcludedAccount, outcomeOperatorDomains } from "./companyOutcomeCounts";
import {
  CompanyResponseTimeSnapshotError,
  type CompanyResponseTimeDecisionRow, type CompanyResponseTimeRequestRow,
  type CompanyResponseTimeSnapshot,
} from "./companyResponseTime";
import { getDb } from "./db";

const DAY_MS = 86_400_000;
const DECISION_ACTION_SET: ReadonlySet<string> = new Set(REFERRAL_DECISION_ACTIONS);
/** Parameter lists stay well below MySQL's placeholder ceiling on very busy 90-day windows. */
const READ_CHUNK = 500;
// REPEATABLE READ establishes one snapshot at the first SELECT below. Avoid combining
// WITH CONSISTENT SNAPSHOT with READ ONLY: this Drizzle version omits MySQL's comma
// (the same lesson as JOB_EXPLORER_SNAPSHOT_CONFIG in jobExplorerStore.ts).
export const COMPANY_RESPONSE_TIME_SNAPSHOT_CONFIG = {
  isolationLevel: "repeatable read", accessMode: "read only",
} as const;

export type CompanyResponseTimeDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export type CompanyResponseTimeSourceRequest = Readonly<{
  id: number;
  jobCompany: string | null;
  coverageVisibleAt: Date | string | null;
  seekerAccountId: number | null;
  seekerEmail: string | null;
  seekerRole: string | null;
  seekerSuspended: boolean | null;
}>;

export type CompanyResponseTimeSourceDecision = Readonly<{
  id: number;
  referralRequestId: number;
  action: string;
  createdAt: Date | string | null;
  actorAccountId: number | null;
  actorEmail: string | null;
  actorRole: string | null;
  actorSuspended: boolean | null;
  actorCanonicalPersonId: number | null;
}>;

export type CompanyResponseTimeSnapshotRows = Readonly<{
  requests: readonly CompanyResponseTimeSourceRequest[];
  decisions: readonly CompanyResponseTimeSourceDecision[];
  domainCompanies: readonly Readonly<{ companyId: number; domain: string }>[];
  operatorDomains?: readonly string[];
}>;

export type CompanyResponseTimeSource = {
  resolveListedCompanyId(input: { slug: string }): Promise<number | null>;
  resolveOwnedRequestCompany(input: { requestId: number; actorUserId: number }): Promise<{ owned: boolean; companyId: number | null }>;
  loadSnapshot(input: { nowMs: number }): Promise<CompanyResponseTimeSnapshot>;
};

const normalizeDomain = (value: string | null | undefined): string => (value ?? "").trim().toLowerCase();
const chunks = <T>(items: readonly T[], size = READ_CHUNK): T[][] => {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size) out.push(items.slice(start, start + size));
  return out;
};

/** Operator, demo and sandbox domains never enter public answer-time cohorts or actors. */
export function isCompanyResponseTimeExcludedDomain(domain: string | null | undefined, operatorDomains: readonly string[]): boolean {
  const value = normalizeDomain(domain);
  if (!value) return false;
  return operatorDomains.some(excluded => {
    const operator = normalizeDomain(excluded);
    return operator.length > 0 && (value === operator || value.endsWith(`.${operator}`));
  });
}

/**
 * Pure snapshot mapper: resolve every directory domain alias to its stable company id,
 * apply the existing sandbox/operator/public-count account exclusions and keep only
 * voluntary approve/pass decisions. The builder still owns ordering, floors, clocks and
 * unresolved-actor accounting.
 */
export function buildCompanyResponseTimeSnapshotFromRows(rows: CompanyResponseTimeSnapshotRows): CompanyResponseTimeSnapshot {
  const operatorDomains = rows.operatorDomains ?? outcomeOperatorDomains();
  const companyByDomain = new Map<string, number>();
  for (const row of rows.domainCompanies) {
    if (!Number.isSafeInteger(row.companyId) || row.companyId <= 0) throw new CompanyResponseTimeSnapshotError();
    const domain = normalizeDomain(row.domain);
    if (!domain) continue;
    const existing = companyByDomain.get(domain);
    if (existing !== undefined && existing !== row.companyId) throw new CompanyResponseTimeSnapshotError();
    companyByDomain.set(domain, row.companyId);
  }
  const requestRows: CompanyResponseTimeRequestRow[] = rows.requests.map(row => {
    const domain = normalizeDomain(row.jobCompany);
    // A sandbox request, admin account, suspended account or operator/test company
    // never contributes (D-393, D-086, D-153, D-582). `isOutcomeCountsExcludedAccount`
    // already refuses the demo seeker/referrer addresses and operator email domains.
    const excludedRequest = row.seekerAccountId === null
      || isOutcomeCountsExcludedAccount({
        id: row.seekerAccountId, canonicalPersonId: null,
        suspended: Boolean(row.seekerSuspended), email: row.seekerEmail, role: row.seekerRole,
      }, operatorDomains)
      || isCompanyResponseTimeExcludedDomain(domain, operatorDomains);
    return {
      id: row.id,
      companyId: domain ? companyByDomain.get(domain) ?? null : null,
      coverageVisibleAt: row.coverageVisibleAt,
      excludedRequest,
    };
  });
  const decisionRows: CompanyResponseTimeDecisionRow[] = rows.decisions
    .filter(row => DECISION_ACTION_SET.has(row.action))
    .map(row => ({
      id: row.id,
      requestId: row.referralRequestId,
      action: row.action,
      createdAt: row.createdAt,
      canonicalPersonId: row.actorCanonicalPersonId,
      // A missing actor row stays unresolved (the builder counts it as unresolvedActor);
      // a present account is excluded by the shared public-count predicate.
      excludedActor: row.actorAccountId !== null && isOutcomeCountsExcludedAccount({
        id: row.actorAccountId, canonicalPersonId: row.actorCanonicalPersonId,
        suspended: Boolean(row.actorSuspended), email: row.actorEmail, role: row.actorRole,
      }, operatorDomains),
    }));
  return { requests: requestRows, decisions: decisionRows };
}

const uniqueIds = (values: readonly number[]): number[] => Array.from(new Set(values));

/**
 * Read the bounded reporting snapshot in one consistent read-only transaction. The first
 * two queries use the 0166 reporting indexes for the 90-day windows; whole-history first
 * answers are then loaded for every candidate request, so a later answer can never
 * resurrect an older one. No query writes, and no email, name or request text leaves
 * this module.
 */
export function drizzleCompanyResponseTimeSource(db: CompanyResponseTimeDb): CompanyResponseTimeSource {
  return {
    async resolveListedCompanyId({ slug }) {
      const rows = await db.select({ id: companies.id, status: companies.status }).from(companies).where(eq(companies.slug, slug)).limit(1);
      const row = rows[0];
      return row && row.status === "listed" ? row.id : null;
    },

    async resolveOwnedRequestCompany({ requestId, actorUserId }) {
      const rows = await db.select({ jobSeekerId: referralRequests.jobSeekerId, jobCompany: jobs.company })
        .from(referralRequests)
        .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
        .where(eq(referralRequests.id, requestId))
        .limit(1);
      const request = rows[0];
      if (!request) return { owned: false, companyId: null };
      let owned = request.jobSeekerId === actorUserId;
      if (!owned) {
        const people = await db.select({ id: users.id, canonicalPersonId: users.canonicalPersonId })
          .from(users).where(inArray(users.id, uniqueIds([actorUserId, request.jobSeekerId])));
        const actor = people.find(person => person.id === actorUserId);
        const owner = people.find(person => person.id === request.jobSeekerId);
        owned = actor?.canonicalPersonId != null && owner?.canonicalPersonId != null
          && actor.canonicalPersonId === owner.canonicalPersonId;
      }
      if (!owned) return { owned: false, companyId: null };
      const domain = normalizeDomain(request.jobCompany);
      if (!domain) return { owned: true, companyId: null };
      const mappings = await db.select({ companyId: companyDomains.companyId }).from(companyDomains).where(eq(companyDomains.domain, domain)).limit(1);
      return { owned: true, companyId: mappings[0]?.companyId ?? null };
    },

    async loadSnapshot({ nowMs }) {
      if (!Number.isSafeInteger(nowMs) || nowMs < 0 || new Date(nowMs).getUTCFullYear() > 9999) throw new CompanyResponseTimeSnapshotError();
      const cutoff = new Date(nowMs - COMPANY_RESPONSE_TIME_WINDOW_DAYS * DAY_MS);
      const now = new Date(nowMs);
      return db.transaction(async tx => {
        const recentDecisionRows = await tx.select({ referralRequestId: referralTransitionEvents.referralRequestId })
          .from(referralTransitionEvents)
          .where(and(
            inArray(referralTransitionEvents.action, [...REFERRAL_DECISION_ACTIONS]),
            gte(referralTransitionEvents.createdAt, cutoff),
            lte(referralTransitionEvents.createdAt, now),
          ));
        const recentRequestRows = await tx.select({ id: referralRequests.id })
          .from(referralRequests)
          .where(and(gte(referralRequests.coverageVisibleAt, cutoff), lte(referralRequests.coverageVisibleAt, now)));
        const candidateIds = uniqueIds([
          ...recentDecisionRows.map(row => row.referralRequestId),
          ...recentRequestRows.map(row => row.id),
        ]);
        if (candidateIds.length === 0) return { requests: [], decisions: [] };
        const requests: CompanyResponseTimeSourceRequest[] = [];
        for (const chunk of chunks(candidateIds)) {
          const rows = await tx.select({
            id: referralRequests.id,
            jobCompany: jobs.company,
            coverageVisibleAt: referralRequests.coverageVisibleAt,
            seekerAccountId: referralRequests.jobSeekerId,
            seekerEmail: users.email,
            seekerRole: users.role,
            seekerSuspended: users.suspended,
          })
            .from(referralRequests)
            .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
            .leftJoin(users, eq(users.id, referralRequests.jobSeekerId))
            .where(inArray(referralRequests.id, chunk));
          requests.push(...rows);
        }
        const jobDomains = Array.from(new Set(requests.map(row => normalizeDomain(row.jobCompany)).filter(Boolean)));
        const domainCompanies: { companyId: number; domain: string }[] = [];
        for (const chunk of chunks(jobDomains)) {
          const rows = await tx.select({ companyId: companyDomains.companyId, domain: companyDomains.domain })
            .from(companyDomains).where(inArray(companyDomains.domain, chunk));
          domainCompanies.push(...rows);
        }
        const decisions: CompanyResponseTimeSourceDecision[] = [];
        for (const chunk of chunks(candidateIds)) {
          const rows = await tx.select({
            id: referralTransitionEvents.id,
            referralRequestId: referralTransitionEvents.referralRequestId,
            action: referralTransitionEvents.action,
            createdAt: referralTransitionEvents.createdAt,
            actorAccountId: users.id,
            actorEmail: users.email,
            actorRole: users.role,
            actorSuspended: users.suspended,
            actorCanonicalPersonId: users.canonicalPersonId,
          })
            .from(referralTransitionEvents)
            .leftJoin(users, eq(users.id, referralTransitionEvents.actorUserId))
            .where(and(
              inArray(referralTransitionEvents.referralRequestId, chunk),
              inArray(referralTransitionEvents.action, [...REFERRAL_DECISION_ACTIONS]),
            ));
          decisions.push(...rows);
        }
        return buildCompanyResponseTimeSnapshotFromRows({ requests, decisions, domainCompanies });
      }, COMPANY_RESPONSE_TIME_SNAPSHOT_CONFIG);
    },
  };
}

/** The process source, or undefined when no database is configured (the route answers 503). */
export async function defaultCompanyResponseTimeSource(): Promise<CompanyResponseTimeSource | undefined> {
  const db = await getDb();
  return db ? drizzleCompanyResponseTimeSource(db) : undefined;
}

/** Shared safe fallback for a request whose company cannot be mapped to a directory company. */
export const COMPANY_RESPONSE_TIME_INSUFFICIENT: CompanyResponseTimeResponse = Object.freeze({
  version: 1 as const, windowDays: COMPANY_RESPONSE_TIME_WINDOW_DAYS, state: "insufficient" as const,
});
