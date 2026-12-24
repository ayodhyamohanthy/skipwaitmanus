// PROOF-public (D-088, D-426 floors): public accept rate, response time, referrals completed
// and consented shared outcomes. One unauthenticated GET, cached briefly, computed from real
// rows on every read. Below a k-anonymity floor the block says "insufficient"; no zero, small
// count, person, request or email ever leaves this file. Every response names its source and
// UTC date (D-088). `PUBLIC_PROOF_ENABLED = false` is the one-line rollback (404, UI hides).
import type { Express, Request, Response } from "express";
import { rateLimit } from "express-rate-limit";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import {
  canonicalPeople, companies, companyDomains, jobs, referralOutcomeReports, referralRequests,
  referralTransitionEvents, userBlocks, users,
} from "../drizzle/schema";
import {
  PUBLIC_PROOF_DECISION_ACTIONS, PUBLIC_PROOF_ENABLED, PUBLIC_PROOF_REFERRED_STATUSES, PUBLIC_PROOF_WINDOW_DAYS,
  publicProofReportSchema, summarizePublicProof, type PublicProofDecision, type PublicProofOutcomeValue,
  type PublicProofReport, type PublicProofSharedOutcome,
} from "../shared/publicProof";
import {
  buildCompanyOutcomeCandidates, isOutcomeCountsExcludedAccount, outcomeOperatorDomains,
} from "./companyOutcomeCounts";
import { getDb } from "./db";
import {
  resolveReferralOutcomeEpoch, type OutcomeAccountFact, type OutcomePersonFact, type OutcomeRequestRow,
  type OutcomeTransitionFact,
} from "./referralOutcomeEligibility";
import { decodeReferralOutcomeRecord } from "./referralOutcomeStore";
import { projectCompanyOutcomes, type ReferralOutcomeRecord } from "../shared/referralOutcomes";
import { captureServerError } from "./sentry";

export type ProofAccountFact = {
  id: number;
  email: string | null;
  role: string | null;
  suspended: boolean;
  canonicalPersonId: number | null;
};
export type ReferralDecisionRow = {
  id: number;
  requestId: number;
  action: string;
  resultingStatus: string;
  createdAt: Date | string;
  actorUserId: number;
  seekerId: number;
  visibleAt: Date | string | null;
};

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const CHUNK_SIZE = 500;
const RATE_LIMIT_PER_MINUTE = 60;

const chunks = <T>(items: readonly T[]): T[][] => {
  const out: T[][] = [];
  for (let index = 0; index < items.length; index += CHUNK_SIZE) out.push(items.slice(index, index + CHUNK_SIZE));
  return out;
};

function epochMs(clock: Date | string | null): number | null {
  if (clock === null) return null;
  const value = clock instanceof Date ? clock.getTime() : Date.parse(clock);
  return Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Reduce decision rows to one fact per request: its earliest approve/review/pass event, with the
 * seeking and deciding accounts proved real (not sandbox, operator, admin or suspended) and the
 * deciding referrer resolved to a canonical person (aliases count once, D-438). A request with
 * an unreadable decision clock is left out whole: its first decision cannot be proved.
 */
export function decisionsToFacts(
  rows: readonly ReferralDecisionRow[],
  accounts: ReadonlyMap<number, ProofAccountFact>,
  operatorDomains: readonly string[] = outcomeOperatorDomains(),
): PublicProofDecision[] {
  const firstByRequest = new Map<number, ReferralDecisionRow>();
  const unorderable = new Set<number>();
  for (const row of rows) {
    if (!(PUBLIC_PROOF_DECISION_ACTIONS as readonly string[]).includes(row.action)) continue;
    const at = epochMs(row.createdAt);
    if (at === null) { unorderable.add(row.requestId); continue; }
    const prior = firstByRequest.get(row.requestId);
    const priorAt = prior ? epochMs(prior.createdAt) : null;
    if (!prior || priorAt === null || at < priorAt || (at === priorAt && row.id < prior.id)) firstByRequest.set(row.requestId, row);
  }
  const facts: PublicProofDecision[] = [];
  for (const [requestId, row] of Array.from(firstByRequest)) {
    if (unorderable.has(requestId)) continue;
    const actor = accounts.get(row.actorUserId);
    const seeker = accounts.get(row.seekerId);
    if (!actor || !seeker || actor.canonicalPersonId === null) continue;
    if (isOutcomeCountsExcludedAccount(actor, operatorDomains) || isOutcomeCountsExcludedAccount(seeker, operatorDomains)) continue;
    const decidedAtMs = epochMs(row.createdAt);
    if (decidedAtMs === null) continue;
    facts.push({
      requestId,
      decidedAtMs,
      visibleAtMs: epochMs(row.visibleAt),
      approved: row.resultingStatus === "approved",
      decidingPersonId: actor.canonicalPersonId,
    });
  }
  return facts.sort((left, right) => left.requestId - right.requestId);
}

type Database = NonNullable<Awaited<ReturnType<typeof getDb>>>;

async function loadProofAccounts(db: Database, ids: readonly number[]): Promise<Map<number, ProofAccountFact>> {
  const accounts = new Map<number, ProofAccountFact>();
  for (const chunk of chunks(ids)) {
    if (chunk.length === 0) continue;
    const rows = await db.select({
      id: users.id, email: users.email, role: users.role, suspended: users.suspended, canonicalPersonId: users.canonicalPersonId,
    }).from(users).where(inArray(users.id, chunk));
    for (const row of rows) {
      accounts.set(row.id, {
        id: row.id, email: row.email ?? null, role: row.role ?? null,
        suspended: Boolean(row.suspended), canonicalPersonId: row.canonicalPersonId ?? null,
      });
    }
  }
  return accounts;
}

type OutcomeSummaryRow = {
  id: number; requestId: number; acceptEventId: number; reporterPersonId: number; actorUserId: number;
  reporterRole: "seeker" | "referrer"; operationId: string; bodyHash: string; revision: number;
  value: "referred" | "interview" | "offer" | "hired" | "no_news" | null;
  shareWithPartner: boolean; includeInCompanyCounts: boolean; createdAt: Date;
  requestRowId: number; jobId: number; jobSeekerId: number; referrerId: number | null; requestStatus: string;
  jobCompany: string;
};

/**
 * The already-public, consented, thresholded company outcome buckets (D-426): only seeker reports
 * where `includeInCompanyCounts` was chosen, on a listed company, with the existing three distinct
 * seekers AND three accepted referrers floor from shared/referralOutcomes.projectCompanyOutcomes.
 * Reuses the outcome module's own eligibility and projection rather than re-implementing consent.
 */
async function loadSharedOutcomes(db: Database, asOfDay: string, operatorDomains: readonly string[]): Promise<PublicProofSharedOutcome[]> {
  const companyRows = await db.select({ id: companies.id, slug: companies.slug, name: companies.name })
    .from(companies).where(eq(companies.status, "listed"));
  if (companyRows.length === 0) return [];
  const companyById = new Map(companyRows.map(company => [company.id, company]));
  const domainRows = await db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain }).from(companyDomains);
  const companyByDomain = new Map<string, { id: number; slug: string; name: string }>();
  for (const row of domainRows) {
    const company = companyById.get(row.companyId);
    const domain = row.domain.trim().toLowerCase();
    if (company && domain) companyByDomain.set(domain, company);
  }
  const domains = Array.from(companyByDomain.keys());
  if (domains.length === 0) return [];

  const rawRows = await db.select({
    id: referralOutcomeReports.id, requestId: referralOutcomeReports.requestId,
    acceptEventId: referralOutcomeReports.acceptEventId, reporterPersonId: referralOutcomeReports.reporterPersonId,
    actorUserId: referralOutcomeReports.actorUserId, reporterRole: referralOutcomeReports.reporterRole,
    operationId: referralOutcomeReports.operationId, bodyHash: referralOutcomeReports.bodyHash,
    revision: referralOutcomeReports.revision, value: referralOutcomeReports.value,
    shareWithPartner: referralOutcomeReports.shareWithPartner,
    includeInCompanyCounts: referralOutcomeReports.includeInCompanyCounts,
    createdAt: referralOutcomeReports.createdAt,
    requestRowId: referralRequests.id, jobId: referralRequests.jobId,
    jobSeekerId: referralRequests.jobSeekerId, referrerId: referralRequests.referrerId,
    requestStatus: referralRequests.status, jobCompany: jobs.company,
  }).from(referralOutcomeReports)
    .innerJoin(referralRequests, eq(referralRequests.id, referralOutcomeReports.requestId))
    .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(inArray(jobs.company, domains))
    .orderBy(asc(referralOutcomeReports.id)) as OutcomeSummaryRow[];
  if (rawRows.length === 0) return [];

  const reportsByCompany = new Map<number, ReferralOutcomeRecord[]>();
  const requests = new Map<number, OutcomeRequestRow>();
  for (const row of rawRows) {
    const company = companyByDomain.get(row.jobCompany.trim().toLowerCase());
    if (!company) continue;
    const record = decodeReferralOutcomeRecord({
      id: row.id, requestId: row.requestId, acceptEventId: row.acceptEventId,
      reporterPersonId: row.reporterPersonId, actorUserId: row.actorUserId, reporterRole: row.reporterRole,
      operationId: row.operationId, bodyHash: row.bodyHash, revision: row.revision, value: row.value,
      shareWithPartner: row.shareWithPartner, includeInCompanyCounts: row.includeInCompanyCounts,
      createdAt: row.createdAt,
    });
    const list = reportsByCompany.get(company.id) ?? [];
    list.push(record);
    reportsByCompany.set(company.id, list);
    requests.set(row.requestRowId, {
      id: row.requestRowId, jobId: row.jobId, jobSeekerId: row.jobSeekerId,
      referrerId: row.referrerId, status: row.requestStatus,
    });
  }
  if (reportsByCompany.size === 0) return [];

  const requestIds = Array.from(requests.keys());
  const eventsByRequest = new Map<number, OutcomeTransitionFact[]>();
  for (const chunk of chunks(requestIds)) {
    if (chunk.length === 0) continue;
    const eventRows = await db.select({
      id: referralTransitionEvents.id, referralRequestId: referralTransitionEvents.referralRequestId,
      action: referralTransitionEvents.action, resultingStatus: referralTransitionEvents.resultingStatus,
      actorUserId: referralTransitionEvents.actorUserId,
    }).from(referralTransitionEvents).where(inArray(referralTransitionEvents.referralRequestId, chunk))
      .orderBy(asc(referralTransitionEvents.id));
    for (const event of eventRows) {
      const list = eventsByRequest.get(event.referralRequestId) ?? [];
      list.push({ id: event.id, action: event.action, resultingStatus: event.resultingStatus, actorUserId: event.actorUserId });
      eventsByRequest.set(event.referralRequestId, list);
    }
  }
  const initialUserIds = new Set<number>();
  for (const request of Array.from(requests.values())) {
    initialUserIds.add(request.jobSeekerId);
    const epoch = resolveReferralOutcomeEpoch(eventsByRequest.get(request.id) ?? []);
    if (epoch) initialUserIds.add(epoch.acceptedReferrerUserId);
  }
  const accounts = new Map<number, OutcomeAccountFact>();
  for (const chunk of chunks(Array.from(initialUserIds))) {
    if (chunk.length === 0) continue;
    const rows = await db.select({
      id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended, email: users.email, role: users.role,
    }).from(users).where(inArray(users.id, chunk));
    for (const row of rows) accounts.set(row.id, { ...row, role: row.role ?? null });
  }
  const personIds = Array.from(new Set(Array.from(accounts.values()).flatMap(account =>
    account.canonicalPersonId === null ? [] : [account.canonicalPersonId])));
  for (const chunk of chunks(personIds)) {
    if (chunk.length === 0) continue;
    const aliasRows = await db.select({
      id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended, email: users.email, role: users.role,
    }).from(users).where(inArray(users.canonicalPersonId, chunk));
    for (const row of aliasRows) accounts.set(row.id, { ...row, role: row.role ?? null });
  }
  const people = new Map<number, OutcomePersonFact>();
  for (const chunk of chunks(personIds)) {
    if (chunk.length === 0) continue;
    const personRows = await db.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended })
      .from(canonicalPeople).where(inArray(canonicalPeople.id, chunk));
    for (const row of personRows) people.set(row.id, { id: row.id, suspended: row.suspended });
  }
  const accountsByPerson = new Map<number, number[]>();
  for (const account of Array.from(accounts.values())) {
    if (account.canonicalPersonId === null) continue;
    const list = accountsByPerson.get(account.canonicalPersonId) ?? [];
    list.push(account.id);
    accountsByPerson.set(account.canonicalPersonId, list);
  }
  const accountIds = Array.from(accounts.keys());
  const blocks = new Set<string>();
  for (const chunk of chunks(accountIds)) {
    if (chunk.length === 0) continue;
    const blockRows = await db.select({ blockerUserId: userBlocks.blockerUserId, blockedUserId: userBlocks.blockedUserId })
      .from(userBlocks).where(and(inArray(userBlocks.blockerUserId, chunk), inArray(userBlocks.blockedUserId, accountIds)));
    for (const row of blockRows) blocks.add(`${row.blockerUserId}:${row.blockedUserId}`);
  }

  const shared: PublicProofSharedOutcome[] = [];
  for (const [companyId, reports] of Array.from(reportsByCompany)) {
    const company = companyById.get(companyId);
    if (!company) continue;
    const candidates = buildCompanyOutcomeCandidates({
      companyId, reports, requests, eventsByRequest, accounts, people, accountsByPerson, blocks, operatorDomains,
    });
    const projected = projectCompanyOutcomes(candidates, { companyId, asOf: asOfDay });
    if (projected.counts.length === 0) continue;
    shared.push({
      slug: company.slug,
      name: company.name,
      counts: projected.counts.map(row => ({ value: row.value as PublicProofOutcomeValue, count: row.count })),
    });
  }
  return shared;
}

/** Reads the real public proof facts and applies the contract's window, floors, sources and date. */
export async function loadPublicProofReport(nowMs: number = Date.now()): Promise<PublicProofReport> {
  const db = await getDb();
  if (!db) throw new Error("public_proof_database_unavailable");
  const operatorDomains = outcomeOperatorDomains();
  const since = new Date(nowMs - PUBLIC_PROOF_WINDOW_DAYS * DAY_MS);
  const until = new Date(nowMs);

  // Requests with at least one referrer decision in the window; their whole-history decisions follow.
  const windowRows = await db.select({ requestId: referralTransitionEvents.referralRequestId })
    .from(referralTransitionEvents)
    .where(and(
      inArray(referralTransitionEvents.action, [...PUBLIC_PROOF_DECISION_ACTIONS]),
      gte(referralTransitionEvents.createdAt, since),
      lte(referralTransitionEvents.createdAt, until),
    ))
    .groupBy(referralTransitionEvents.referralRequestId);
  const windowRequestIds = windowRows.map(row => row.requestId);

  const decisionRows: Array<{
    id: number; requestId: number; action: string; resultingStatus: string; createdAt: Date;
    actorUserId: number; seekerId: number; visibleAt: Date | null;
  }> = [];
  for (const chunk of chunks(windowRequestIds)) {
    if (chunk.length === 0) continue;
    const rows = await db.select({
      id: referralTransitionEvents.id,
      requestId: referralTransitionEvents.referralRequestId,
      action: referralTransitionEvents.action,
      resultingStatus: referralTransitionEvents.resultingStatus,
      createdAt: referralTransitionEvents.createdAt,
      actorUserId: referralTransitionEvents.actorUserId,
      seekerId: referralRequests.jobSeekerId,
      visibleAt: referralRequests.coverageVisibleAt,
    }).from(referralTransitionEvents)
      .innerJoin(referralRequests, eq(referralRequests.id, referralTransitionEvents.referralRequestId))
      .where(and(
        inArray(referralTransitionEvents.referralRequestId, chunk),
        inArray(referralTransitionEvents.action, [...PUBLIC_PROOF_DECISION_ACTIONS]),
      ));
    decisionRows.push(...rows);
  }

  const completedRows = await db.selectDistinct({
    requestId: referralTransitionEvents.referralRequestId,
    seekerId: referralRequests.jobSeekerId,
    referrerId: referralRequests.referrerId,
  }).from(referralTransitionEvents)
    .innerJoin(referralRequests, eq(referralRequests.id, referralTransitionEvents.referralRequestId))
    .where(inArray(referralTransitionEvents.resultingStatus, [...PUBLIC_PROOF_REFERRED_STATUSES]));

  const accountIds = new Set<number>();
  for (const row of decisionRows) { accountIds.add(row.actorUserId); accountIds.add(row.seekerId); }
  for (const row of completedRows) {
    accountIds.add(row.seekerId);
    if (row.referrerId !== null) accountIds.add(row.referrerId);
  }
  const accounts = await loadProofAccounts(db, Array.from(accountIds));

  const decisions = decisionsToFacts(decisionRows, accounts, operatorDomains);
  const completedReferralRequestIds = new Set<number>();
  for (const row of completedRows) {
    const seeker = accounts.get(row.seekerId);
    if (!seeker || isOutcomeCountsExcludedAccount(seeker, operatorDomains)) continue;
    const referrer = row.referrerId === null ? null : accounts.get(row.referrerId);
    if (referrer && isOutcomeCountsExcludedAccount(referrer, operatorDomains)) continue;
    completedReferralRequestIds.add(row.requestId);
  }

  const asOfDay = new Date(nowMs).toISOString().slice(0, 10);
  const sharedOutcomes = await loadSharedOutcomes(db, asOfDay, operatorDomains);
  return summarizePublicProof({
    decisions,
    completedReferralRequestIds: Array.from(completedReferralRequestIds),
    sharedOutcomes,
  }, nowMs);
}

export type PublicProofRouteDeps = {
  enabled?: () => boolean;
  load?: () => Promise<PublicProofReport>;
  /** Test overrides only; production uses 60 requests a minute per client. */
  rateLimitMax?: number;
  rateWindowMs?: number;
};

export function registerPublicProofRoutes(app: Express, deps: PublicProofRouteDeps = {}): void {
  const enabled = deps.enabled ?? (() => PUBLIC_PROOF_ENABLED);
  const load = deps.load ?? (() => loadPublicProofReport());
  const windowMs = deps.rateWindowMs ?? 60_000;
  const limiter = rateLimit({
    windowMs, limit: deps.rateLimitMax ?? RATE_LIMIT_PER_MINUTE,
    standardHeaders: "draft-7", legacyHeaders: false,
    handler: (_req: Request, res: Response) => {
      res.set("Retry-After", String(Math.max(1, Math.ceil(windowMs / 1_000))));
      res.set("Cache-Control", "no-store");
      res.status(429).json({ error: "rate_limited" });
    },
  });
  app.get("/api/public-proof", limiter, async (_req: Request, res: Response) => {
    if (!enabled()) {
      res.set("Cache-Control", "no-store");
      return res.status(404).json({ error: "not_available" });
    }
    try {
      const report = publicProofReportSchema.parse(await load());
      res.set("Cache-Control", "public, max-age=300");
      return res.json(report);
    } catch {
      try {
        captureServerError(new Error("Public proof read failed"), { feature: "public_proof" });
        res.locals.errorReported = true;
      } catch {
        // Reporting must never change the response.
      }
      res.set("Cache-Control", "no-store");
      return res.status(503).json({ error: "temporarily_unavailable" });
    }
  });
}
