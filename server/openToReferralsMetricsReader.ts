// OPEN-metrics (D-425, D-531): the Drizzle reader behind the pure aggregate
// calculator. One consistent MySQL transaction; canonical-person mapping across
// every alias; sandbox and operator exclusion; scoped companies and windows.
// Missing sources stay null; no seeded fallback and no outbox input.
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import {
  canonicalPeople, companyDomains, jobs, openReferralConsents, openReferralInterests,
  openReferralTargets, referralRequests, referralTransitionEvents, users,
} from "../drizzle/schema";
import { SANDBOX_DOMAIN, isSandboxAccount } from "../shared/sandboxRequests";
import {
  openReferralMetricsQuerySchema, openReferralMetricsSnapshotSchema,
  type OpenReferralMetricsQuery, type OpenReferralMetricsSnapshot,
} from "../shared/openToReferralsMetrics";
import { getDb } from "./db";
import { operatorDomains as defaultOperatorDomains } from "./flowBaseline";
import type { OpenReferralMetricsSource } from "./openToReferralsMetrics";

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
const WEEK_MS = 7 * 86_400_000;

export class OpenReferralMetricsUnavailableError extends Error {
  constructor() {
    super("Open referrals metrics database is unavailable");
    this.name = "OpenReferralMetricsUnavailableError";
  }
}

export type OpenReferralExclusion = "none" | "sandbox" | "operator";
export type OpenReferralAccountHint = { email?: string | null; role?: string | null };

/** The whole-person classification: any sandbox alias wins, then operator domain or admin role. */
export function classifyOpenReferralPerson(accounts: readonly OpenReferralAccountHint[], operatorDomains: readonly string[]): OpenReferralExclusion {
  const operators = new Set(operatorDomains.map(domain => domain.trim().toLowerCase()).filter(Boolean));
  let operator = false;
  for (const account of accounts) {
    const email = (account.email ?? "").trim().toLowerCase();
    const domain = email.includes("@") ? email.slice(email.lastIndexOf("@") + 1) : "";
    if (isSandboxAccount(email) || domain === SANDBOX_DOMAIN) return "sandbox";
    if (account.role === "admin" || (domain !== "" && operators.has(domain))) operator = true;
  }
  return operator ? "operator" : "none";
}

const toIso = (value: Date | string): string => new Date(value).toISOString();

function normalizeAction(action: string): "approve" | "review" | "pass" | "decline" | "claim" | "other" {
  return action === "approve" || action === "review" || action === "pass" || action === "decline" || action === "claim" ? action : "other";
}

const normalizeResultingStatus = (status: string): "approved" | "other" => status === "approved" ? "approved" : "other";

async function readOpenReferralMetricsSnapshot(
  tx: Tx, query: OpenReferralMetricsQuery, end: Date, transitionFloor: Date, operator: readonly string[],
): Promise<OpenReferralMetricsSnapshot> {
  const domainRows = await tx.select({ companyId: companyDomains.companyId, domain: companyDomains.domain })
    .from(companyDomains).where(inArray(companyDomains.companyId, query.companyIds));
  const companyByDomain = new Map(domainRows.map(row => [row.domain.trim().toLowerCase(), row.companyId]));
  const domains = Array.from(companyByDomain.keys());

  const consentRows = await tx.select({
    id: openReferralConsents.id, personId: openReferralConsents.canonicalPersonId, granted: openReferralConsents.consent,
    source: openReferralConsents.source, policyVersion: openReferralConsents.policyVersion, createdAt: openReferralConsents.createdAt,
  }).from(openReferralConsents).where(lt(openReferralConsents.createdAt, end));
  const consents = consentRows.map(row => ({
    id: row.id, personId: row.personId, granted: Boolean(row.granted), source: row.source,
    policyVersion: row.policyVersion, createdAt: toIso(row.createdAt),
  }));

  const targetRows = await tx.select({
    consentId: openReferralTargets.consentId, companyId: openReferralTargets.companyId, catalogJobId: openReferralTargets.catalogJobId,
  }).from(openReferralTargets)
    .innerJoin(openReferralConsents, eq(openReferralConsents.id, openReferralTargets.consentId))
    .where(lt(openReferralConsents.createdAt, end));
  const targets = targetRows.map(row => ({ consentId: row.consentId, companyId: row.companyId, catalogJobId: row.catalogJobId }));

  const interestRows = await tx.select({
    id: openReferralInterests.id, consentId: openReferralInterests.consentId, seekerPersonId: openReferralInterests.seekerPersonId,
    referrerPersonId: openReferralInterests.referrerPersonId, companyId: openReferralInterests.companyId,
    catalogJobId: openReferralInterests.catalogJobId, requestId: openReferralInterests.referralRequestId,
    createdAt: openReferralInterests.createdAt,
  }).from(openReferralInterests)
    .where(and(inArray(openReferralInterests.companyId, query.companyIds), lt(openReferralInterests.createdAt, end)));
  const interests = interestRows.map(row => ({
    id: row.id, consentId: row.consentId, seekerPersonId: row.seekerPersonId, referrerPersonId: row.referrerPersonId,
    companyId: row.companyId, catalogJobId: row.catalogJobId, requestId: row.requestId, createdAt: toIso(row.createdAt),
  }));

  const requestColumns = {
    id: referralRequests.id, seekerUserId: referralRequests.jobSeekerId, domain: jobs.company,
    createdAt: referralRequests.createdAt, firstVisibleAt: referralRequests.coverageVisibleAt,
  };
  const scopedRequests = domains.length === 0 ? [] : await tx.select(requestColumns)
    .from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(and(inArray(jobs.company, domains), lt(referralRequests.createdAt, end)));
  const linkedIds = Array.from(new Set(interests.flatMap(row => row.requestId === null ? [] : [row.requestId])));
  const knownRequestIds = new Set(scopedRequests.map(row => row.id));
  const missingLinkedIds = linkedIds.filter(id => !knownRequestIds.has(id));
  const linkedRequests = missingLinkedIds.length === 0 ? [] : await tx.select(requestColumns)
    .from(referralRequests).innerJoin(jobs, eq(jobs.id, referralRequests.jobId))
    .where(inArray(referralRequests.id, missingLinkedIds));
  const rawRequests = [...scopedRequests, ...linkedRequests].flatMap(row => {
    const companyId = companyByDomain.get(row.domain.trim().toLowerCase());
    return companyId === undefined ? [] : [{ ...row, companyId }];
  });

  const requestIds = rawRequests.map(row => row.id);
  const transitionRows = requestIds.length === 0 ? [] : await tx.select({
    id: referralTransitionEvents.id, requestId: referralTransitionEvents.referralRequestId,
    actorUserId: referralTransitionEvents.actorUserId, operationKey: referralTransitionEvents.operationKey,
    action: referralTransitionEvents.action, resultingStatus: referralTransitionEvents.resultingStatus,
    createdAt: referralTransitionEvents.createdAt,
  }).from(referralTransitionEvents)
    .where(and(
      inArray(referralTransitionEvents.referralRequestId, requestIds),
      gte(referralTransitionEvents.createdAt, transitionFloor),
      lt(referralTransitionEvents.createdAt, end),
    ));

  const userIds = Array.from(new Set([...rawRequests.map(row => row.seekerUserId), ...transitionRows.map(row => row.actorUserId)]));
  const accountRows = userIds.length === 0 ? [] : await tx.select({ id: users.id, canonicalPersonId: users.canonicalPersonId })
    .from(users).where(inArray(users.id, userIds));
  const personByUser = new Map(accountRows.map(row => [row.id, row.canonicalPersonId]));
  const identity = { resolved: true };
  const personOf = (userId: number): number | null => {
    const personId = personByUser.get(userId);
    if (personId === undefined || personId === null) { identity.resolved = false; return null; }
    return personId;
  };
  const requests = rawRequests.flatMap(row => {
    const seekerPersonId = personOf(row.seekerUserId);
    return seekerPersonId === null ? [] : [{
      id: row.id, seekerPersonId, companyId: row.companyId, createdAt: toIso(row.createdAt),
      firstVisibleAt: row.firstVisibleAt === null ? null : toIso(row.firstVisibleAt),
    }];
  });
  const keptRequestIds = new Set(requests.map(row => row.id));
  const transitions = transitionRows.flatMap(row => {
    if (!keptRequestIds.has(row.requestId)) return [];
    const actorPersonId = personOf(row.actorUserId);
    return actorPersonId === null ? [] : [{
      id: row.id, requestId: row.requestId, actorPersonId, operationKey: row.operationKey,
      action: normalizeAction(row.action), resultingStatus: normalizeResultingStatus(row.resultingStatus),
      createdAt: toIso(row.createdAt),
    }];
  });

  const referencedPeople = Array.from(new Set([
    ...consents.map(row => row.personId), ...interests.flatMap(row => [row.seekerPersonId, row.referrerPersonId]),
    ...requests.map(row => row.seekerPersonId), ...transitions.map(row => row.actorPersonId),
  ]));
  let people: OpenReferralMetricsSnapshot["people"] = null;
  if (identity.resolved) {
    if (referencedPeople.length === 0) people = [];
    else {
      const knownPeople = await tx.select({ id: canonicalPeople.id }).from(canonicalPeople).where(inArray(canonicalPeople.id, referencedPeople));
      const aliasRows = await tx.select({ personId: users.canonicalPersonId, email: users.email, role: users.role })
        .from(users).where(inArray(users.canonicalPersonId, referencedPeople));
      const knownIds = new Set(knownPeople.map(row => row.id));
      if (referencedPeople.some(id => !knownIds.has(id))) people = null;
      else {
        const aliases = new Map<number, OpenReferralAccountHint[]>();
        for (const row of aliasRows) {
          if (row.personId === null) continue;
          const list = aliases.get(row.personId) ?? [];
          list.push({ email: row.email, role: row.role });
          aliases.set(row.personId, list);
        }
        people = referencedPeople
          .map(personId => ({ personId, exclusion: classifyOpenReferralPerson(aliases.get(personId) ?? [], operator) }))
          .sort((left, right) => left.personId - right.personId);
      }
    }
  }

  return openReferralMetricsSnapshotSchema.parse({
    people, consents, targets, interests, requests, transitions,
    prompts: null, privacyComplaints: null, pilot: null,
  });
}

export type DrizzleOpenReferralMetricsOptions = {
  getDb?: typeof getDb;
  operatorDomains?: () => readonly string[];
};

export function createDrizzleOpenReferralMetricsSource(options: DrizzleOpenReferralMetricsOptions = {}): OpenReferralMetricsSource {
  const readDb = options.getDb ?? getDb;
  const operator = options.operatorDomains ?? defaultOperatorDomains;
  return {
    async loadSnapshot(input) {
      const query = openReferralMetricsQuerySchema.parse(input);
      const db = await readDb();
      if (!db) throw new OpenReferralMetricsUnavailableError();
      const end = new Date(query.endExclusive);
      const transitionFloor = new Date(Date.parse(query.startAt) - 2 * WEEK_MS);
      return db.transaction(tx => readOpenReferralMetricsSnapshot(tx, query, end, transitionFloor, operator()));
    },
  };
}
