// D-018 baseline: the aggregate the admin flow-health panel shows, built from a
// FlowBaselineSource so the maths is testable without a database.
//
// Rules this file keeps:
//  - aggregate only: every number is a count over rows, never a name, email,
//    user id or request text;
//  - operator domains (skipwait.me's own company and the admin mailbox) are
//    excluded from "external referrers", because operator activity is not
//    marketplace supply;
//  - availability uses the company directory's own predicate
//    (isOpenReferrer), so the panel cannot disagree with /api/companies;
//  - an outcome bucket is only counted from a row that proves it. Nothing is
//    inferred from a missing value.
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";
import { isDemandEligibleSeeker } from "../shared/companyDemand";
import { BASELINE_WINDOW_DAYS, baselineWeekStarts, companyDomainFamily, decisionLatencyHours, daysSince, emptyFlowBaseline, isExternalReferrerDomain, isPaidWalletInForce, isVerifiedReferrerProfile, OPERATOR_COMPANY_SLUG, weekKeyFor, type FlowBaseline, type FlowBaselineWeek } from "../shared/flowBaseline";
import { REFERRAL_DECISION_ACTIONS } from "../shared/referral";
import { SANDBOX_DOMAIN } from "../shared/sandboxRequests";
import { isReferrerReverifyCurrent } from "../shared/reverify";
import { isOpenReferrer } from "./companyDirectory";
import { getDb } from "./db";
import { drizzleFlowBaselineSource, type BaselineReferrerRow, type BaselineRequestRow, type FlowBaselineSource } from "./flowBaselineSource";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const MAX_COMPANY_ROWS = 12;
const DECISION_ACTIONS: ReadonlySet<string> = new Set(REFERRAL_DECISION_ACTIONS);
// D-757/D-859: a rules-post decline is a decision, so claim plus every shared decision
// action (including decline) makes a referrer active instead of only the older four.
const ACTIVITY_ACTIONS: ReadonlySet<string> = new Set(["claim", ...REFERRAL_DECISION_ACTIONS]);

/** skipwait.me's own domains: the launch seed's own page, the sandbox demo domain (D-393) and the admin mailbox domain. */
export function operatorDomains(adminEmail: string | null | undefined = process.env.SKIPWAIT_ADMIN_EMAIL): string[] {
  const own = LAUNCH_COMPANY_SEED.filter(seed => seed.slug === OPERATOR_COMPANY_SLUG).flatMap(seed => seed.domains);
  const admin = (adminEmail ?? "").split("@")[1]?.trim().toLowerCase();
  return Array.from(new Set([...own.map(domain => domain.trim().toLowerCase()), SANDBOX_DOMAIN, ...(admin ? [admin] : [])]));
}

const toMs = (value: Date | string | number): number => (value instanceof Date ? value.getTime() : new Date(value).getTime());

type OutcomeCounts = { accepted: number; passed: number; expired: number; declined: number; withdrawn: number; waiting: number };

// D-180000 (D-71000): actions whose rules-request branch closes the request to terminal declined.
const RULES_RELEASE_ACTIONS: ReadonlySet<string> = new Set(["claim_lapse", "step_back", "referred_lapse"]);

function outcomeOf(request: BaselineRequestRow, wasPassed: boolean, wasHired: boolean, releasedClosed: boolean = false): keyof OutcomeCounts {
  if (request.status === "approved" || request.status === "intro_made" || request.status === "interview" || request.status === "offer") return "accepted";
  if (request.status === "withdrawn") return "withdrawn";
  // D-736: "closed" is also how a Hired referral ends. Only a closing progress
  // transition (the Hired milestone) makes it accepted; expire and legacy
  // closed rows with no transition stay expired.
  if (request.status === "closed") return wasHired ? "accepted" : "expired";
  // D-180000 (D-71000): a rules request closed by its release path (step back, claim lapse,
  // referred lapse) ends terminal declined with no referrer decline; it counts as expired.
  if (request.status === "declined") return releasedClosed ? "expired" : "declined";
  return wasPassed ? "passed" : "waiting";
}

export type BuildFlowBaselineOptions = { nowMs?: number; windowDays?: number; operatorDomains?: readonly string[] };

export async function buildFlowBaseline(source: FlowBaselineSource, options: BuildFlowBaselineOptions = {}): Promise<FlowBaseline> {
  const nowMs = options.nowMs ?? Date.now();
  const operator = options.operatorDomains ?? operatorDomains();
  const operatorSet = new Set(operator.map(domain => domain.trim().toLowerCase()).filter(Boolean));
  const weeks = baselineWeekStarts(nowMs, options.windowDays ?? BASELINE_WINDOW_DAYS);
  if (weeks.length === 0) return emptyFlowBaseline(nowMs, operator);
  const windowStartMs = nowMs - (weeks.length * WEEK_MS);

  const [requests, passedIds, transitions, referrerProfiles, domainRows, wallets] = await Promise.all([
    source.loadRequests(), source.loadPassedRequestIds(), source.loadTransitionsSince(windowStartMs),
    source.loadReferrerProfiles(), source.loadCompanyDomains(), source.loadSubscriberWallets(),
  ]);

  const passed = new Set(passedIds);
  // D-736: the closing transition decides a closed ask. An accepted request reaches
  // "closed" through progress only at the Hired milestone (shared/referrerRecord.ts
  // maps closed to hired; server/db.ts updateReferralProgress writes progress -> closed).
  const hiredClosedIds = new Set<number>();
  for (const transition of transitions) {
    if (transition.action === "progress" && transition.resultingStatus === "closed") hiredClosedIds.add(transition.requestId);
  }
  // D-180000 (D-71000): a rules request closed by a release action (claim_lapse, step_back,
  // referred_lapse) ends status declined with no referrer decline; it counts as expired.
  const releasedClosedIds = new Set<number>();
  for (const transition of transitions) {
    if (RULES_RELEASE_ACTIONS.has(transition.action) && transition.resultingStatus === "declined") releasedClosedIds.add(transition.requestId);
  }
  const companyByDomain = new Map(domainRows.map(row => [row.domain.trim().toLowerCase(), row.companyId]));
  // D-828: a listed company's exact registered domains count as one company keyed by its
  // primary domain (the resolveListedCompanyDomainFamily rule, D-363); unlisted or hidden
  // domains are absent from the map and stay their own exact key.
  const domainFamily = companyDomainFamily(domainRows);
  const companyKey = (domain: string) => domainFamily.get(domain) ?? domain;

  // D-494 freshness (REVERIFY_ENFORCE on: verified in 30 days and not bounced): one predicate per
  // referrer profile, shared by the coverage table and active external supply so the panel cannot
  // count a stale or bounced referrer as active supply while excluding it from coverage (D-794).
  const reverifyCurrentById = new Map(referrerProfiles.map(row => [row.userId, isReferrerReverifyCurrent(row.workEmailVerifiedAt, nowMs, row.workEmailBouncedAt)]));
  const withFreshness = (row: BaselineReferrerRow) => ({ ...row, reverifyCurrent: reverifyCurrentById.get(row.userId) ?? false });
  // Coverage: external verified referrers with the directory's own availability predicate.
  // Sandbox (D-393) and operator-domain accounts are not marketplace supply and never get a coverage row.
  const verified = referrerProfiles.filter(row => isVerifiedReferrerProfile(withFreshness(row)) && isExternalReferrerDomain(row.workEmailDomain, operator));
  const slots = await source.loadAllocatedSlotCounts(verified.map(row => row.userId));
  const coverageByDomain = new Map<string, { verified: number; available: number; pausedOrFull: number }>();
  for (const referrer of verified) {
    const domain = (referrer.workEmailDomain ?? "").trim().toLowerCase();
    if (!domain) continue;
    const company = companyKey(domain);
    const entry = coverageByDomain.get(company) ?? { verified: 0, available: 0, pausedOrFull: 0 };
    entry.verified += 1;
    if (isOpenReferrer(referrer, domain, slots.get(referrer.userId) ?? 0, nowMs)) entry.available += 1;
    else entry.pausedOrFull += 1;
    coverageByDomain.set(company, entry);
  }

  // Waiting demand and weekly outcomes come from the request rows themselves.
  const waitingByDomain = new Map<string, { waiting: number; oldestMs: number }>();
  const buckets = new Map<string, FlowBaselineWeek>(weeks.map(weekStart => [weekStart, { weekStart, asks: 0, accepted: 0, passed: 0, expired: 0, declined: 0, withdrawn: 0, waiting: 0, uncovered: 0, referredWithin7Days: 0 }]));
  // D-800: the baseline's weekly cohort, latency samples and north-star share count real asks only:
  // operator domains (D-704/D-593) and admin or suspended seekers (D-086/D-710) are not market asks.
  const isRealAsk = (request: BaselineRequestRow, domain: string): boolean => !operatorSet.has(domain) && !operatorSet.has(companyKey(domain)) && isDemandEligibleSeeker(request, operator);
  const createdById = new Map<number, number>();
  for (const request of requests) {
    const domain = request.companyDomain.trim().toLowerCase();
    const company = companyKey(domain);
    // Waiting demand is current state, not a weekly outcome: a pending unassigned
    // request counts regardless of the week it was created (D-174/D-624), except
    // operator domains, which are not external market demand (D-704), and an admin
    // or suspended seeker, which is never live demand (D-086/D-710).
    if (request.status === "pending" && request.referrerId === null && !operatorSet.has(domain) && !operatorSet.has(company) && isDemandEligibleSeeker(request, operator)) {
      const demand = waitingByDomain.get(company) ?? { waiting: 0, oldestMs: toMs(request.createdAt) };
      demand.waiting += 1;
      demand.oldestMs = Math.min(demand.oldestMs, toMs(request.createdAt));
      waitingByDomain.set(company, demand);
    }
    if (!isRealAsk(request, domain)) continue;
    createdById.set(request.id, toMs(request.createdAt));
    const bucket = buckets.get(weekKeyFor(toMs(request.createdAt), weeks) ?? "");
    if (!bucket) continue;
    bucket.asks += 1;
    const outcome = outcomeOf(request, passed.has(request.id), hiredClosedIds.has(request.id), releasedClosedIds.has(request.id));
    bucket[outcome] += 1;
    if ((coverageByDomain.get(company)?.verified ?? 0) === 0) bucket.uncovered += 1;
  }

  // Expiries are the sweep's own events: when the ask actually lapsed, not when it was written.
  // D-907: count an expire only for a real ask (createdById holds every request that passed
  // isRealAsk, including one created before the window); operator, admin, suspended and
  // sandbox asks never inflate the card.
  let expiriesTotal = 0;
  let expiriesLast7 = 0;
  const firstInWindow = new Map<number, number>();
  for (const transition of transitions) {
    const at = toMs(transition.createdAt);
    if (transition.action === "expire" && createdById.has(transition.requestId)) {
      expiriesTotal += 1;
      if (at >= nowMs - WEEK_MS) expiriesLast7 += 1;
    }
    if (!DECISION_ACTIONS.has(transition.action) || !createdById.has(transition.requestId)) continue;
    if (!Number.isFinite(at) || at < windowStartMs || at > nowMs) continue;
    const current = firstInWindow.get(transition.requestId);
    if (current === undefined || at < current) firstInWindow.set(transition.requestId, at);
  }
  // D-50000001: an older ask may already have had a pass before this window.
  // A colleague's later decision is still activity, but cannot restart the response clock.
  const olderIds = Array.from(firstInWindow.keys()).filter(id => {
    const createdAt = createdById.get(id);
    return createdAt !== undefined && createdAt < windowStartMs;
  });
  const prior = await source.loadPriorDecisionRequestIds(olderIds, windowStartMs);
  const latencySamples: number[] = [];
  for (const [requestId, decidedAt] of Array.from(firstInWindow.entries())) {
    if (prior.has(requestId)) continue;
    const createdAt = createdById.get(requestId);
    if (createdAt !== undefined && decidedAt >= createdAt) latencySamples.push(decidedAt - createdAt);
  }
  const latency = decisionLatencyHours(latencySamples);

  // D-038-B north star: asks first marked Referred within 7 days of first visibility.
  // A referral "counts" when it reaches intro_made via the referrer's mark or the
  // seeker's confirmation. The clock starts at first visibility (coverageVisibleAt;
  // pre-0095 rows: creation).
  const firstReferredAt = new Map<number, number>();
  for (const transition of transitions) {
    const at = toMs(transition.createdAt);
    if (!Number.isFinite(at)) continue;
    const isReferralMark = (transition.action === "progress" && transition.resultingStatus === "intro_made") ||
      (transition.action === "seeker_confirmed_referred" && transition.resultingStatus === "intro_made");
    if (!isReferralMark) continue;
    const current = firstReferredAt.get(transition.requestId);
    if (current === undefined || at < current) firstReferredAt.set(transition.requestId, at);
  }
  // The percentage is the share of the window's asks, the same asks the weekly table
  // counts: an ask created before the window never enters the numerator or the denominator.
  let referredWithin7DaysTotal = 0;
  for (const request of requests) {
    if (!isRealAsk(request, request.companyDomain.trim().toLowerCase())) continue;
    const referredAt = firstReferredAt.get(request.id);
    if (referredAt === undefined) continue;
    const bucket = buckets.get(weekKeyFor(toMs(request.createdAt), weeks) ?? "");
    if (!bucket) continue;
    const visibleAt = request.coverageVisibleAt != null ? toMs(request.coverageVisibleAt) : toMs(request.createdAt);
    if (visibleAt !== null && referredAt - visibleAt <= 7 * DAY_MS) {
      referredWithin7DaysTotal += 1;
      bucket.referredWithin7Days = (bucket.referredWithin7Days ?? 0) + 1;
    }
  }
  const windowAsks = Array.from(buckets.values()).reduce((total, bucket) => total + bucket.asks, 0);
  const referredWithin7DaysPct = windowAsks === 0 ? 0 : Math.round((referredWithin7DaysTotal / windowAsks) * 100);

  // External referrer activity: distinct verified referrers who acted, operator domains excluded.
  const referrerById = new Map(referrerProfiles.map(row => [row.userId, row]));
  const activeInWindow = new Set<number>();
  const activeLast7 = new Set<number>();
  for (const transition of transitions) {
    if (!ACTIVITY_ACTIONS.has(transition.action)) continue;
    const at = toMs(transition.createdAt);
    const referrer = referrerById.get(transition.actorUserId);
    if (!referrer || !isVerifiedReferrerProfile(withFreshness(referrer))) continue;
    if (!isExternalReferrerDomain(referrer.workEmailDomain, operator)) continue;
    activeInWindow.add(referrer.userId);
    if (at >= nowMs - WEEK_MS) activeLast7.add(referrer.userId);
  }

  const coverageRows = Array.from(coverageByDomain.entries()).map(([companyDomain, entry]) => ({ companyDomain, verifiedReferrers: entry.verified, availableReferrers: entry.available, pausedOrFull: entry.pausedOrFull, waitingAsks: waitingByDomain.get(companyDomain)?.waiting ?? 0 }))
    .sort((a, b) => b.waitingAsks - a.waitingAsks || b.availableReferrers - a.availableReferrers || a.companyDomain.localeCompare(b.companyDomain));
  const coverage = coverageRows.slice(0, MAX_COMPANY_ROWS);
  // D-729: the D-064 3×3 supply count (three outside companies with at least three available referrers each; the old pass bar is superseded by D-046) covers every verified company, not only the top-12 rows the table shows.
  // D-805: the D-064 weekly reading also needs the 1+ and 2+ pipeline counts, from the same full list before the slice.
  // D-1335: the D-064 weekly reading's Verified, Available now and Paused or full columns are referrer totals over the same full list.
  const coverageSummary = {
    totalCompanies: coverageRows.length,
    shownCompanies: coverage.length,
    atOrAboveOneAvailable: coverageRows.filter(row => row.availableReferrers >= 1).length,
    atOrAboveTwoAvailable: coverageRows.filter(row => row.availableReferrers >= 2).length,
    atOrAboveThreeAvailable: coverageRows.filter(row => row.availableReferrers >= 3).length,
    totalVerifiedReferrers: coverageRows.reduce((total, row) => total + row.verifiedReferrers, 0),
    totalAvailableReferrers: coverageRows.reduce((total, row) => total + row.availableReferrers, 0),
    totalPausedOrFull: coverageRows.reduce((total, row) => total + row.pausedOrFull, 0),
  };

  const demandRows = Array.from(waitingByDomain.entries()).map(([companyDomain, entry]) => {
    const coverage = coverageByDomain.get(companyDomain);
    return { companyDomain, waitingAsks: entry.waiting, oldestWaitingDays: daysSince(entry.oldestMs, nowMs), verifiedReferrers: coverage?.verified ?? 0, availableReferrers: coverage?.available ?? 0, pausedOrFull: coverage?.pausedOrFull ?? 0 };
  })
    .sort((a, b) => b.waitingAsks - a.waitingAsks || b.oldestWaitingDays - a.oldestWaitingDays || a.companyDomain.localeCompare(b.companyDomain));
  const demand = demandRows.slice(0, MAX_COMPANY_ROWS);
  // D-799: the demand table's top-12 slice reports how many companies with waiting demand exist in full.
  const demandSummary = {
    totalCompanies: demandRows.length,
    shownCompanies: demand.length,
  };

  // Subscribers (D-018, D-153): a wallet counts only while its paid plan is in force at nowMs
  // (active banded including cancelled-inside-term, or an active catalog plan); a trial is a
  // Free wallet inside its window. A stored non-free plan outside the rule is not a subscriber.
  const paidWallets = wallets.filter(wallet => isPaidWalletInForce(wallet, nowMs));
  const byPlan = new Map<string, number>();
  for (const wallet of paidWallets) byPlan.set(wallet.plan, (byPlan.get(wallet.plan) ?? 0) + 1);
  let trialing = 0;
  for (const wallet of wallets) {
    if (wallet.plan !== "free" || !wallet.trialEndsAt) continue;
    if (toMs(wallet.trialEndsAt) > nowMs) trialing += 1;
  }
  const subscribers = {
    paid: paidWallets.length,
    trialing,
    byPlan: Array.from(byPlan.entries()).map(([plan, planCount]) => ({ plan, count: planCount })).sort((a, b) => b.count - a.count || a.plan.localeCompare(b.plan)),
  };

  // D-910: the data-quality row counts the same real-ask cohort inside the window as the weekly table,
  // not every request row ever (admin, suspended and out-of-window asks are not current market asks).
  const unmappedCompanies = new Set(requests
    .filter(request => {
      const domain = request.companyDomain.trim().toLowerCase();
      return isRealAsk(request, domain) && weekKeyFor(toMs(request.createdAt), weeks) !== null && domain && !companyByDomain.has(domain);
    })
    .map(request => request.companyDomain.trim().toLowerCase()));
  // ADMIN-baseline-no-transition-scope, ADMIN-baseline-no-transition-buckets (D-9000): the row counts the
  // same in-window real-ask cohort as the weekly table beside it (isRealAsk and the table's UTC-week bucket
  // rule weekKeyFor(createdAt, weeks) !== null), not a second raw SQL predicate: operator domains (and their
  // listed aliases), admin accounts, suspended users and suspended people are excluded, and an ask before the
  // earliest UTC week bucket is never counted even when it falls inside the rolling 28 days. Every transition
  // for an in-bucket ask happens after its creation, so loadTransitionsSince(windowStartMs) covers it because
  // every bucket start is on or after windowStartMs.
  const transitionedIds = new Set(transitions.map(transition => transition.requestId));
  const asksWithoutTransition = requests
    .filter(request => {
      const domain = request.companyDomain.trim().toLowerCase();
      return weekKeyFor(toMs(request.createdAt), weeks) !== null && isRealAsk(request, domain) && !transitionedIds.has(request.id);
    })
    .length;
  const dataQuality = [
    { id: "asks_without_transition", label: "Asks with no state-machine record", count: asksWithoutTransition, hint: "A request row in this window with no transition event at all; operator, admin, suspended and sandbox asks excluded; the next read of that ask should be audited." },
    { id: "companies_off_directory", label: "Company domains not in the directory", count: unmappedCompanies.size, hint: "Asks carry a domain the company directory does not list, so availability cannot be derived for them." },
    { id: "paid_wallet_without_term", label: "Paid wallets with no term end", count: wallets.filter(wallet => wallet.plan !== "free" && wallet.subscriptionCurrentTermEnd === null).length, hint: "A paid plan whose entitlement clock is missing; plan credits would not expire." },
  ].filter(row => row.count > 0);

  return {
    windowDays: weeks.length * 7,
    generatedAt: new Date(nowMs).toISOString(),
    weeks: weeks.map(weekStart => buckets.get(weekStart)!),
    expiries: { total: expiriesTotal, last7Days: expiriesLast7 },
    decisionLatency: { sampleSize: latencySamples.length, medianHours: latency.medianHours, p90Hours: latency.p90Hours },
    coverage,
    coverageAll: coverageRows,
    coverageSummary,
    demandSummary,
    demand,
    demandAll: demandRows,
    externalReferrers: { activeLast7Days: activeLast7.size, activeInWindow: activeInWindow.size, excludedOperatorDomains: [...operator] },
    subscribers,
    referredWithin7DaysPct,
    dataQuality,
  };
}

/**
 * The live baseline for the admin panel. A database-less dev server gets the
 * zero baseline: the panel is honest about having measured nothing.
 */
export async function getReferralFlowBaseline(nowMs: number = Date.now()): Promise<FlowBaseline> {
  const operator = operatorDomains();
  const db = await getDb();
  if (!db) return emptyFlowBaseline(nowMs, operator);
  return buildFlowBaseline(drizzleFlowBaselineSource(db), { nowMs, operatorDomains: operator });
}
