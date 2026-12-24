import { and, asc, eq, inArray } from "drizzle-orm";
import {
  canonicalPeople, companies, companyDomains, jobs, referralOutcomeReports, referralRequests,
  referralTransitionEvents, userBlocks, users,
} from "../drizzle/schema";
import {
  projectCompanyOutcomes, type CompanyOutcomeCandidate, type CompanyOutcomes, type ReferralOutcomeRecord,
} from "../shared/referralOutcomes";
import { isSandboxAccount } from "../shared/sandboxRequests";
import { getDb } from "./db";
import {
  decideReferralOutcomeEligibility, hasReferralOutcomeReferredProof, resolveReferralOutcomeEpoch,
  type OutcomeAccountFact, type OutcomeDatabase, type OutcomeEligibilityFacts, type OutcomePersonFact,
  type OutcomeRequestRow, type OutcomeTransitionFact,
} from "./referralOutcomeEligibility";
import { decodeReferralOutcomeRecord } from "./referralOutcomeStore";
import { captureServerError } from "./sentry";

export class CompanyOutcomeUnavailableError extends Error {
  constructor() {
    super("Company outcomes are unavailable");
    this.name = "CompanyOutcomeUnavailableError";
  }
}

/** Operator/sandbox/demo fixtures never contribute to public company counts. */
export function outcomeOperatorDomains(env: NodeJS.ProcessEnv = process.env): readonly string[] {
  const admin = (env.SKIPWAIT_ADMIN_EMAIL ?? "").split("@")[1]?.trim().toLowerCase();
  return Array.from(new Set(["skipwait.me", "reviewer.skipwait.me", ...(admin ? [admin] : [])]));
}

export function isOutcomeCountsExcludedAccount(
  account: OutcomeAccountFact | null | undefined,
  operatorDomains: readonly string[] = outcomeOperatorDomains(),
): boolean {
  if (!account || account.suspended) return true;
  const email = (account.email ?? "").trim().toLowerCase();
  if (!email || !email.includes("@")) return true;
  if (isSandboxAccount(email)) return true;
  if ((account.role ?? "").trim().toLowerCase() === "admin") return true;
  const domain = email.slice(email.lastIndexOf("@") + 1);
  return operatorDomains.some(excluded => domain === excluded || domain.endsWith(`.${excluded}`));
}

function blockedBetween(
  leftPersonId: number | null,
  rightPersonId: number | null,
  accountsByPerson: ReadonlyMap<number, readonly number[]>,
  blocks: ReadonlySet<string>,
): boolean {
  if (leftPersonId === null || rightPersonId === null || leftPersonId === rightPersonId) return false;
  const left = accountsByPerson.get(leftPersonId) ?? [];
  const right = accountsByPerson.get(rightPersonId) ?? [];
  return left.some(leftId => right.some(rightId => blocks.has(`${leftId}:${rightId}`) || blocks.has(`${rightId}:${leftId}`)));
}

/** Pure candidate builder: complete report history reduced with refreshed current facts. */
export function buildCompanyOutcomeCandidates(input: {
  companyId: number;
  reports: readonly ReferralOutcomeRecord[];
  requests: ReadonlyMap<number, OutcomeRequestRow>;
  eventsByRequest: ReadonlyMap<number, readonly OutcomeTransitionFact[]>;
  accounts: ReadonlyMap<number, OutcomeAccountFact>;
  people: ReadonlyMap<number, OutcomePersonFact>;
  accountsByPerson: ReadonlyMap<number, readonly number[]>;
  blocks: ReadonlySet<string>;
  operatorDomains?: readonly string[];
}): CompanyOutcomeCandidate[] {
  const operatorDomains = input.operatorDomains ?? outcomeOperatorDomains();
  const factsByRequest = new Map<number, {
    epoch: ReturnType<typeof resolveReferralOutcomeEpoch>;
    referrerPersonId: number | null;
    decision: ReturnType<typeof decideReferralOutcomeEligibility>;
    excluded: boolean;
  }>();
  const factsFor = (request: OutcomeRequestRow) => {
    const cached = factsByRequest.get(request.id);
    if (cached) return cached;
    const events = input.eventsByRequest.get(request.id) ?? [];
    const epoch = resolveReferralOutcomeEpoch(events);
    const seekerAccount = input.accounts.get(request.jobSeekerId) ?? null;
    const acceptedReferrerAccount = epoch ? input.accounts.get(epoch.acceptedReferrerUserId) ?? null : null;
    const seekerPersonId = seekerAccount?.canonicalPersonId ?? null;
    const referrerPersonId = acceptedReferrerAccount?.canonicalPersonId ?? null;
    const seekerPerson = seekerPersonId !== null ? input.people.get(seekerPersonId) ?? null : null;
    const acceptedReferrerPerson = referrerPersonId !== null ? input.people.get(referrerPersonId) ?? null : null;
    const facts: OutcomeEligibilityFacts = {
      request,
      actorUserId: request.jobSeekerId,
      actorAccount: seekerAccount,
      actorPerson: seekerPerson,
      seekerAccount,
      seekerPerson,
      acceptedReferrerAccount,
      acceptedReferrerPerson,
      epoch,
      referredProof: epoch ? hasReferralOutcomeReferredProof(events, epoch.acceptEventId) : false,
      blocked: blockedBetween(seekerPersonId, referrerPersonId, input.accountsByPerson, input.blocks),
    };
    const decision = decideReferralOutcomeEligibility(facts, { referrerSessionFresh: true, requireReferred: true });
    const excludedFor = (personId: number | null) => personId !== null && (input.accountsByPerson.get(personId) ?? [personId]).some(accountId => {
      const account = input.accounts.get(accountId);
      return !account || isOutcomeCountsExcludedAccount(account, operatorDomains);
    });
    const excluded = excludedFor(seekerPersonId) || excludedFor(referrerPersonId)
      || !acceptedReferrerAccount || isOutcomeCountsExcludedAccount(seekerAccount, operatorDomains)
      || isOutcomeCountsExcludedAccount(acceptedReferrerAccount, operatorDomains);
    const value = { epoch, referrerPersonId, decision, excluded };
    factsByRequest.set(request.id, value);
    return value;
  };
  return input.reports.map(report => {
    const request = input.requests.get(report.requestId);
    if (!request) {
      return { report, companyId: input.companyId, acceptedReferrerPersonId: null, currentAcceptEventId: null, eligible: false };
    }
    const facts = factsFor(request);
    const eligible = facts.decision.state === "authorized"
      && facts.decision.authorization.reporterRole === "seeker"
      && facts.decision.authorization.reporterPersonId === report.reporterPersonId
      && !facts.excluded;
    return {
      report,
      companyId: input.companyId,
      acceptedReferrerPersonId: facts.referrerPersonId,
      currentAcceptEventId: facts.epoch?.acceptEventId ?? null,
      eligible,
    };
  });
}

type CompanyOutcomeSummaryRow = {
  id: number; requestId: number; acceptEventId: number; reporterPersonId: number; actorUserId: number;
  reporterRole: "seeker" | "referrer"; operationId: string; bodyHash: string; revision: number;
  value: "referred" | "interview" | "offer" | "hired" | "no_news" | null;
  shareWithPartner: boolean; includeInCompanyCounts: boolean; createdAt: Date;
  requestRowId: number; jobId: number; jobSeekerId: number; referrerId: number | null; requestStatus: string;
};

async function computeCompanyOutcomes(db: OutcomeDatabase, slug: string, nowMs: number): Promise<CompanyOutcomes | null> {
  const asOf = new Date(nowMs).toISOString().slice(0, 10);
  const [company] = await db.select({ id: companies.id, status: companies.status }).from(companies)
    .where(eq(companies.slug, slug)).limit(1);
  if (!company || company.status !== "listed") return null;
  const domains = (await db.select({ domain: companyDomains.domain }).from(companyDomains)
    .where(eq(companyDomains.companyId, company.id)))
    .map(row => row.domain.trim().toLowerCase()).filter(Boolean);
  if (domains.length === 0) return projectCompanyOutcomes([], { companyId: company.id, asOf });

  // All report history for this company's jobs, including tombstones and nonconsenting rows;
  // consent/eligibility filtering happens only inside the shared projection.
  const rows = await db.select({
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
    requestStatus: referralRequests.status,
  }).from(referralOutcomeReports)
    .innerJoin(referralRequests, eq(referralRequests.id, referralOutcomeReports.requestId))
    .innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(inArray(jobs.company, domains))
    .orderBy(asc(referralOutcomeReports.id)) as CompanyOutcomeSummaryRow[];
  if (rows.length === 0) return projectCompanyOutcomes([], { companyId: company.id, asOf });

  const reports = rows.map(row => decodeReferralOutcomeRecord({
    id: row.id, requestId: row.requestId, acceptEventId: row.acceptEventId,
    reporterPersonId: row.reporterPersonId, actorUserId: row.actorUserId, reporterRole: row.reporterRole,
    operationId: row.operationId, bodyHash: row.bodyHash, revision: row.revision, value: row.value,
    shareWithPartner: row.shareWithPartner, includeInCompanyCounts: row.includeInCompanyCounts,
    createdAt: row.createdAt,
  }));
  const requests = new Map<number, OutcomeRequestRow>();
  for (const row of rows) requests.set(row.requestRowId, {
    id: row.requestRowId, jobId: row.jobId, jobSeekerId: row.jobSeekerId,
    referrerId: row.referrerId, status: row.requestStatus,
  });
  const requestIds = Array.from(requests.keys());
  const eventRows = await db.select({
    id: referralTransitionEvents.id, referralRequestId: referralTransitionEvents.referralRequestId,
    action: referralTransitionEvents.action, resultingStatus: referralTransitionEvents.resultingStatus,
    actorUserId: referralTransitionEvents.actorUserId,
  }).from(referralTransitionEvents).where(inArray(referralTransitionEvents.referralRequestId, requestIds))
    .orderBy(asc(referralTransitionEvents.id));
  const eventsByRequest = new Map<number, OutcomeTransitionFact[]>();
  for (const event of eventRows) {
    const list = eventsByRequest.get(event.referralRequestId) ?? [];
    list.push({ id: event.id, action: event.action, resultingStatus: event.resultingStatus, actorUserId: event.actorUserId });
    eventsByRequest.set(event.referralRequestId, list);
  }
  const initialUserIds = new Set<number>();
  for (const request of Array.from(requests.values())) {
    initialUserIds.add(request.jobSeekerId);
    const epoch = resolveReferralOutcomeEpoch(eventsByRequest.get(request.id) ?? []);
    if (epoch) initialUserIds.add(epoch.acceptedReferrerUserId);
  }
  const accountRows = await db.select({
    id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended,
    email: users.email, role: users.role,
  }).from(users).where(inArray(users.id, Array.from(initialUserIds)));
  const accounts = new Map<number, OutcomeAccountFact>();
  for (const row of accountRows) accounts.set(row.id, { ...row, role: row.role ?? null });
  const personIds = Array.from(new Set(Array.from(accounts.values()).flatMap(account =>
    account.canonicalPersonId === null ? [] : [account.canonicalPersonId])));
  if (personIds.length) {
    const aliasRows = await db.select({
      id: users.id, canonicalPersonId: users.canonicalPersonId, suspended: users.suspended,
      email: users.email, role: users.role,
    }).from(users).where(inArray(users.canonicalPersonId, personIds));
    for (const row of aliasRows) accounts.set(row.id, { ...row, role: row.role ?? null });
  }
  const people = new Map<number, OutcomePersonFact>();
  if (personIds.length) {
    const personRows = await db.select({ id: canonicalPeople.id, suspended: canonicalPeople.suspended })
      .from(canonicalPeople).where(inArray(canonicalPeople.id, personIds));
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
  if (accountIds.length) {
    const blockRows = await db.select({ blockerUserId: userBlocks.blockerUserId, blockedUserId: userBlocks.blockedUserId })
      .from(userBlocks).where(and(inArray(userBlocks.blockerUserId, accountIds), inArray(userBlocks.blockedUserId, accountIds)));
    for (const row of blockRows) blocks.add(`${row.blockerUserId}:${row.blockedUserId}`);
  }
  const candidates = buildCompanyOutcomeCandidates({
    companyId: company.id, reports, requests, eventsByRequest, accounts, people, accountsByPerson, blocks,
  });
  return projectCompanyOutcomes(candidates, { companyId: company.id, asOf });
}

/**
 * Public all-time company projection. `null` means unknown/hidden company (API 404);
 * any store/schema failure throws CompanyOutcomeUnavailableError (API 503, never a fabricated zero).
 */
export async function loadCompanyOutcomes(input: {
  slug: string; nowMs?: number; db?: OutcomeDatabase | null;
}): Promise<CompanyOutcomes | null> {
  const nowMs = input.nowMs ?? Date.now();
  if (!Number.isFinite(nowMs)) throw new CompanyOutcomeUnavailableError();
  try {
    const db = input.db === undefined ? (await getDb()) as unknown as OutcomeDatabase | null : input.db;
    if (!db) throw new CompanyOutcomeUnavailableError();
    return await computeCompanyOutcomes(db, input.slug, nowMs);
  } catch (error) {
    if (error instanceof CompanyOutcomeUnavailableError) throw error;
    captureServerError(new Error("Company outcome counts failed"), { feature: "referral_outcome_counts" });
    throw new CompanyOutcomeUnavailableError();
  }
}
