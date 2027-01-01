// Baseline metrics contract for the admin flow-health panel (D-018).
//
// D-018 asks for a baseline, not a dashboard: asks per week by outcome and
// coverage, expiries, time to a referrer's first decision, verified referrers
// per company including paused/full, weekly active external referrers with
// operator domains excluded, waiting demand, paying subscribers and
// data-quality rows.
//
// Everything here is aggregate and derived from timestamps, so the maths is
// pure and testable without a database. No field may ever carry a name, an
// email, a user id or request text — the panel is admin-only, and the columns
// are counts.
import { z } from "zod";
import { isBandedPlan } from "./acceptedAskCost";
import { isDemandEligibleSeeker } from "./companyDemand";
import { isPaidPlanActive } from "./planEntitlements";

/** Four weeks: long enough to see a trend, short enough to act on. */
export const BASELINE_WINDOW_DAYS = 28;

/** The company page that belongs to skipwait.me itself; its referrers are operators, not demand. */
export const OPERATOR_COMPANY_SLUG = "skipwait";

export const flowBaselineWeekSchema = z.object({
  /** UTC Monday 00:00 of the week, ISO date. */
  weekStart: z.string(),
  asks: z.number().int().nonnegative(),
  accepted: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  /** Terminal closures: expiry/closed rows and a rules request closed by its release path (D-180000). */
  expired: z.number().int().nonnegative(),
  /** Terminal referrer declines: historic rows (D-021 stopped writing them); a rules release close counts as expired, not declined (D-180000). */
  declined: z.number().int().nonnegative(),
  withdrawn: z.number().int().nonnegative(),
  waiting: z.number().int().nonnegative(),
  /** Asks from that week whose company has no verified referrer today. */
  uncovered: z.number().int().nonnegative(),
  /** Asks first marked Referred within 7 days of first visibility (D-038-B north star). */
  referredWithin7Days: z.number().int().nonnegative().optional(),
});

export const flowBaselineSchema = z.object({
  windowDays: z.number().int().positive(),
  generatedAt: z.string(),
  weeks: z.array(flowBaselineWeekSchema),
  expiries: z.object({ total: z.number().int().nonnegative(), last7Days: z.number().int().nonnegative() }),
  decisionLatency: z.object({
    sampleSize: z.number().int().nonnegative(),
    medianHours: z.number().nullable(),
    p90Hours: z.number().nullable(),
  }),
  coverage: z.array(z.object({
    companyDomain: z.string(),
    verifiedReferrers: z.number().int().nonnegative(),
    availableReferrers: z.number().int().nonnegative(),
    pausedOrFull: z.number().int().nonnegative(),
    waitingAsks: z.number().int().nonnegative(),
  })),
  /** D-1480: the complete sorted verified-company list before the coverage table's top-12 slice. Optional so older API answers still parse. */
  coverageAll: z.array(z.object({
    companyDomain: z.string(),
    verifiedReferrers: z.number().int().nonnegative(),
    availableReferrers: z.number().int().nonnegative(),
    pausedOrFull: z.number().int().nonnegative(),
    waitingAsks: z.number().int().nonnegative(),
  })).optional(),
  /** Counts over every verified company before the coverage table's top-12 slice (D-729, D-805). Optional so older API answers still parse. */
  coverageSummary: z.object({
    totalCompanies: z.number().int().nonnegative(),
    shownCompanies: z.number().int().nonnegative(),
    /** D-064 pipeline counts: companies with 1+ and 2+ available referrers (D-805). Optional so older API answers still parse. */
    atOrAboveOneAvailable: z.number().int().nonnegative().optional(),
    atOrAboveTwoAvailable: z.number().int().nonnegative().optional(),
    atOrAboveThreeAvailable: z.number().int().nonnegative(),
    /** D-1335: the D-064 weekly reading's referrer totals over every verified company. Optional so older API answers still parse. */
    totalVerifiedReferrers: z.number().int().nonnegative().optional(),
    totalAvailableReferrers: z.number().int().nonnegative().optional(),
    totalPausedOrFull: z.number().int().nonnegative().optional(),
  }).optional(),
  /** Counts over every company with waiting demand before the demand table's top-12 slice (D-799). Optional so older API answers still parse. */
  demandSummary: z.object({
    totalCompanies: z.number().int().nonnegative(),
    shownCompanies: z.number().int().nonnegative(),
  }).optional(),
  demand: z.array(z.object({
    companyDomain: z.string(),
    waitingAsks: z.number().int().nonnegative(),
    oldestWaitingDays: z.number().int().nonnegative(),
    verifiedReferrers: z.number().int().nonnegative(),
    availableReferrers: z.number().int().nonnegative(),
    pausedOrFull: z.number().int().nonnegative(),
  })),
  /** D-1351: the complete sorted waiting-demand list before the top-12 slice. Optional so older API answers still parse. */
  demandAll: z.array(z.object({
    companyDomain: z.string(),
    waitingAsks: z.number().int().nonnegative(),
    oldestWaitingDays: z.number().int().nonnegative(),
    verifiedReferrers: z.number().int().nonnegative(),
    availableReferrers: z.number().int().nonnegative(),
    pausedOrFull: z.number().int().nonnegative(),
  })).optional(),
  externalReferrers: z.object({
    activeLast7Days: z.number().int().nonnegative(),
    activeInWindow: z.number().int().nonnegative(),
    excludedOperatorDomains: z.array(z.string()),
  }),
  subscribers: z.object({
    paid: z.number().int().nonnegative(),
    trialing: z.number().int().nonnegative(),
    byPlan: z.array(z.object({ plan: z.string(), count: z.number().int().nonnegative() })),
  }),
  /** Share of asks first marked Referred within 7 days of first visibility (D-038-B north star). Optional in the client schema so older API responses still parse. */
  referredWithin7DaysPct: z.number().int().nonnegative().optional(),
  dataQuality: z.array(z.object({
    id: z.string(),
    label: z.string(),
    count: z.number().int().nonnegative(),
    hint: z.string(),
  })),
});

export type FlowBaseline = z.infer<typeof flowBaselineSchema>;
export type FlowBaselineWeek = z.infer<typeof flowBaselineWeekSchema>;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Monday 00:00 UTC of the week containing `ms`. */
export function utcWeekStartMs(ms: number): number {
  const date = new Date(ms);
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const weekday = new Date(midnight).getUTCDay(); // 0 = Sunday
  const daysSinceMonday = (weekday + 6) % 7;
  return midnight - daysSinceMonday * DAY_MS;
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The baseline's week buckets, oldest first, exactly `windowDays` wide. */
export function baselineWeekStarts(nowMs: number, windowDays: number = BASELINE_WINDOW_DAYS): string[] {
  const weeks = Math.max(1, Math.floor(windowDays / 7));
  const current = utcWeekStartMs(nowMs);
  const starts: string[] = [];
  for (let index = weeks - 1; index >= 0; index -= 1) starts.push(isoDay(current - index * 7 * DAY_MS));
  return starts;
}

/** Which bucket a timestamp belongs to, or null when it is outside the window. */
export function weekKeyFor(ms: number, weekStarts: readonly string[]): string | null {
  const key = isoDay(utcWeekStartMs(ms));
  return weekStarts.includes(key) ? key : null;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Median and p90 of a sample in hours. The median averages the two middle
 * values on an even sample (what a reader expects from "median"); p90 is
 * nearest-rank. Both are null when the sample is empty: an unmeasured median is
 * unknown, never zero.
 */
export function decisionLatencyHours(samplesMs: readonly number[]): { medianHours: number | null; p90Hours: number | null } {
  const hours = samplesMs.filter(value => Number.isFinite(value) && value >= 0).sort((a, b) => a - b).map(value => value / (60 * 60 * 1000));
  if (hours.length === 0) return { medianHours: null, p90Hours: null };
  const middle = Math.floor(hours.length / 2);
  const median = hours.length % 2 === 1 ? hours[middle]! : (hours[middle - 1]! + hours[middle]!) / 2;
  const rank = Math.min(hours.length - 1, Math.max(0, Math.ceil(hours.length * 0.9) - 1));
  return { medianHours: round1(median), p90Hours: round1(hours[rank]!) };
}

/** True when a verified referrer's domain is not one skipwait.me itself operates (an operator domain or any of its subdomains). */
export function isExternalReferrerDomain(domain: string | null | undefined, operatorDomains: readonly string[]): boolean {
  const normalized = (domain ?? "").trim().toLowerCase();
  if (!normalized) return false;
  return !operatorDomains.some(operator => {
    const entry = operator.trim().toLowerCase();
    return Boolean(entry) && (normalized === entry || normalized.endsWith(`.${entry}`));
  });
}

/** The wallet fields the paid-in-force rule reads: plan ids and term clocks only, no identity. */
export type PaidWalletInForce = {
  plan: string;
  subscriptionStatus: string | null;
  subscriptionCurrentTermStart: Date | null;
  subscriptionCurrentTermEnd: Date | null;
};

/**
 * True while a wallet's paid plan is in force at `nowMs` (D-018, D-153). A banded
 * plan follows activeBand (PAY-cancel-keeps-term): it counts while its status is
 * active, non_renewing or cancelled and its paid term covers now, so a cancelled
 * wallet inside its term still counts and term end ends it. A catalog plan follows
 * isPaidPlanActive. Any other stored plan (Free, retired Pro/Max, reserved ids) is
 * not paid.
 */
export function isPaidWalletInForce(wallet: PaidWalletInForce, nowMs: number): boolean {
  if (isBandedPlan(wallet.plan)) {
    return (wallet.subscriptionStatus === "active" || wallet.subscriptionStatus === "non_renewing" || wallet.subscriptionStatus === "cancelled") &&
      wallet.subscriptionCurrentTermStart !== null && wallet.subscriptionCurrentTermStart.getTime() <= nowMs &&
      wallet.subscriptionCurrentTermEnd !== null && wallet.subscriptionCurrentTermEnd.getTime() > nowMs;
  }
  return isPaidPlanActive(wallet, new Date(nowMs));
}

/** Fields the verified-referrer coverage rule reads: counts and dates only, no identity. */
export type CoverageReferrerCandidate = {
  accountType?: string | null;
  workEmailDomain?: string | null;
  workEmailVerifiedAt?: Date | string | null;
  workEmailBouncedAt?: Date | string | null;
  /** Caller-computed D-494 freshness predicate (REVERIFY_ENFORCE on: verified in 30 days and not bounced). */
  reverifyCurrent?: boolean;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
};

/**
 * The one verified-referrer rule for coverage (D-018, D-593, D-610): a referrer
 * profile whose work email is verified and whose account and canonical person
 * are not suspended. Paused or at-capacity referrers stay verified and are
 * reported separately; operator and sandbox domains are checked with
 * isExternalReferrerDomain.
 */
export function isVerifiedReferrerProfile(row: CoverageReferrerCandidate): boolean {
  return row.accountType === "referrer" && Boolean(row.workEmailVerifiedAt) && row.reverifyCurrent !== false && !row.userSuspended && row.personSuspended !== true;
}

/** Verified, external referrers grouped by normalised work-email domain. */
export function countVerifiedCoverageByDomain(referrers: readonly CoverageReferrerCandidate[], operatorDomains: readonly string[]): Map<string, number> {
  const coverage = new Map<string, number>();
  for (const referrer of referrers) {
    if (!isVerifiedReferrerProfile(referrer)) continue;
    if (!isExternalReferrerDomain(referrer.workEmailDomain, operatorDomains)) continue;
    const domain = (referrer.workEmailDomain ?? "").trim().toLowerCase();
    coverage.set(domain, (coverage.get(domain) ?? 0) + 1);
  }
  return coverage;
}

/** Flow-health "Company coverage gaps" row (D-610): aggregate counts only. */
export type CoverageGap = { companyDomain: string; waitingRequests: number; verifiedCoverage: number };
export type CoverageGapRequest = { companyDomain: string; status: string; referrerId: number | null; role?: string | null; userSuspended?: boolean | null; personSuspended?: boolean | null; email?: string | null };
/** D-820: counts over the full uncovered-gap list before the top-12 slice. */
export type CoverageGapsSummary = { totalCompanies: number; shownCompanies: number };
/** The coverage-gaps table's top-12 slice (D-610). */
export const COVERAGE_GAP_LIMIT = 12;

/** A registered company-domain row: exact domain, its company and whether it is the primary domain. */
export type RegisteredCompanyDomain = { companyId: number; domain: string; isPrimary?: boolean | null };

const normalizeCompanyDomain = (domain: string) => domain.trim().toLowerCase();

/**
 * D-828: maps every exact registered domain of a listed company to one company key
 * (the company's primary domain), mirroring resolveListedCompanyDomainFamily (D-363).
 * Exact registered domains only: an unlisted domain, subdomain or suffix never matches
 * (it is simply absent from the map and stays its own key). A domain claimed by more
 * than one company is ambiguous and never grouped.
 */
export function companyDomainFamily(rows: readonly RegisteredCompanyDomain[]): Map<string, string> {
  const byCompany = new Map<number, Map<string, boolean>>();
  for (const row of rows) {
    const domain = normalizeCompanyDomain(row.domain);
    if (!domain) continue;
    const owned = byCompany.get(row.companyId) ?? new Map<string, boolean>();
    owned.set(domain, (owned.get(domain) ?? false) || row.isPrimary === true);
    byCompany.set(row.companyId, owned);
  }
  const owners = new Map<string, Set<number>>();
  for (const [companyId, owned] of Array.from(byCompany.entries())) {
    for (const domain of Array.from(owned.keys())) {
      const ids = owners.get(domain) ?? new Set<number>();
      ids.add(companyId);
      owners.set(domain, ids);
    }
  }
  const family = new Map<string, string>();
  for (const [companyId, owned] of Array.from(byCompany.entries())) {
    const ordered = Array.from(owned.entries()).map(([domain, isPrimary]) => ({ domain, isPrimary }))
      .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0));
    const unambiguous = ordered.filter(row => owners.get(row.domain)?.size === 1);
    const key = unambiguous[0]?.domain;
    if (!key) continue;
    for (const row of unambiguous) family.set(row.domain, key);
  }
  return family;
}

/**
 * Flow-health "Company coverage gaps" (D-610): eligible waiting requests (D-086/D-710)
 * at companies with no verified, external referrer, largest waiting count first.
 * The full sorted list before any top-12 slice (D-820).
 * D-828: with registered company-domain rows, a listed company's exact domains count as one
 * company keyed by its primary domain; without them (or with an empty list) every domain is
 * its own company, exactly as before.
 */
export function listCoverageGaps(referrers: readonly CoverageReferrerCandidate[], requests: readonly CoverageGapRequest[], operatorDomains: readonly string[], companyDomains: readonly RegisteredCompanyDomain[] = []): CoverageGap[] {
  const family = companyDomainFamily(companyDomains);
  const companyKey = (domain: string) => family.get(domain) ?? domain;
  const coverage = new Map<string, number>();
  for (const [domain, count] of Array.from(countVerifiedCoverageByDomain(referrers, operatorDomains).entries())) {
    const key = companyKey(domain);
    coverage.set(key, (coverage.get(key) ?? 0) + count);
  }
  const operator = new Set(operatorDomains.map(domain => domain.trim().toLowerCase()).filter(Boolean));
  const waitingByCompany = new Map<string, number>();
  for (const request of requests) {
    if (request.status !== "pending" || request.referrerId) continue;
    if (!isDemandEligibleSeeker(request, operatorDomains)) continue;
    const domain = normalizeCompanyDomain(request.companyDomain);
    if (operator.has(domain)) continue;
    const company = companyKey(domain);
    if (operator.has(company)) continue;
    waitingByCompany.set(company, (waitingByCompany.get(company) ?? 0) + 1);
  }
  return Array.from(waitingByCompany.entries())
    .map(([companyDomain, waitingRequests]) => ({ companyDomain, waitingRequests, verifiedCoverage: coverage.get(companyDomain) ?? 0 }))
    .filter(item => item.verifiedCoverage === 0)
    .sort((a, b) => b.waitingRequests - a.waitingRequests);
}

/** Flow-health "Company coverage gaps" (D-610): the full list capped at `limit` (12 by default). */
export function computeCoverageGaps(referrers: readonly CoverageReferrerCandidate[], requests: readonly CoverageGapRequest[], operatorDomains: readonly string[], limit = COVERAGE_GAP_LIMIT, companyDomains: readonly RegisteredCompanyDomain[] = []): CoverageGap[] {
  return listCoverageGaps(referrers, requests, operatorDomains, companyDomains).slice(0, Math.max(0, limit));
}

/** D-820: the full uncovered-gap count and the displayed rows, from the same list the table slices. */
export function summarizeCoverageGaps(referrers: readonly CoverageReferrerCandidate[], requests: readonly CoverageGapRequest[], operatorDomains: readonly string[], limit = COVERAGE_GAP_LIMIT, companyDomains: readonly RegisteredCompanyDomain[] = []): CoverageGapsSummary {
  const all = listCoverageGaps(referrers, requests, operatorDomains, companyDomains);
  return { totalCompanies: all.length, shownCompanies: Math.min(all.length, Math.max(0, limit)) };
}

/** Days since the oldest waiting ask, floored at 0. */
export function daysSince(ms: number, nowMs: number): number {
  return Math.max(0, Math.floor((nowMs - ms) / DAY_MS));
}

/** The zero baseline: a database-less dev server reports nothing, never invented numbers. */
export function emptyFlowBaseline(nowMs: number, operatorDomains: readonly string[] = []): FlowBaseline {
  const weeks = baselineWeekStarts(nowMs).map(weekStart => ({ weekStart, asks: 0, accepted: 0, passed: 0, expired: 0, declined: 0, withdrawn: 0, waiting: 0, uncovered: 0, referredWithin7Days: 0 }));
  return {
    windowDays: BASELINE_WINDOW_DAYS,
    generatedAt: new Date(nowMs).toISOString(),
    weeks,
    expiries: { total: 0, last7Days: 0 },
    decisionLatency: { sampleSize: 0, medianHours: null, p90Hours: null },
    coverage: [],
    coverageAll: [],
    coverageSummary: { totalCompanies: 0, shownCompanies: 0, atOrAboveOneAvailable: 0, atOrAboveTwoAvailable: 0, atOrAboveThreeAvailable: 0, totalVerifiedReferrers: 0, totalAvailableReferrers: 0, totalPausedOrFull: 0 },
    demandSummary: { totalCompanies: 0, shownCompanies: 0 },
    demand: [],
    demandAll: [],
    externalReferrers: { activeLast7Days: 0, activeInWindow: 0, excludedOperatorDomains: [...operatorDomains] },
    subscribers: { paid: 0, trialing: 0, byPlan: [] },
    referredWithin7DaysPct: 0,
    dataQuality: [],
  };
}
