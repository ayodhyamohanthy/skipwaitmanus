// RECORD-referrer-home (D-552, packet docs/plans/STICKY-homes.md): the referrer's private record.
//   GET /api/referrer/record
// Composes data that already exists (no new schema): accepted/Referred requests (D-038), outcome rows
// when REFERRAL_OUTCOMES_ENABLED is on, sourced bonus facts (D-099) when BONUS_PAGES_ENABLED is on,
// and banded waiting demand at the verified company (D-086 floor of 3). SkipWait never pays referrers
// (D-055). The referrer session gate (D-057/D-245) guards this route before it runs; the same read
// endpoint is the agent path under the person's own grant (D-443).
import type { Express, Request, Response } from "express";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { companies, companyDomains, jobs, referralRequests, referralTransitionEvents } from "../drizzle/schema";
import { toPublicDemand } from "../shared/companyDemand";
import { isFresh, sourceHostAllowed, type PublicBonus } from "../shared/referralBonus";
import { normalizeReferralRoleTitle } from "../shared/referralTitle";
import { REFERRAL_OUTCOMES_ENABLED, type referralOutcomeValueSchema } from "../shared/referralOutcomes";
import {
  REFERRER_RECORD_PATH, bonusPayableDate, referrerRecordResponseSchema, referrerRecordStateOf,
  type ReferrerRecordBonus, type ReferrerRecordOutcome, type ReferrerRecordPerson, type ReferrerRecordResponse,
} from "../shared/referrerRecord";
import { loadCompanyDemand } from "./companyDemand";
import { getDb, getVerifiedWorkEmailAccess } from "./db";
import { hasReferralOutcomeReferredProof, resolveReferralOutcomeEpoch } from "./referralOutcomeEligibility";
import { readReferralOutcomes } from "./referralOutcomeStore";
import { defaultReferralBonusStore, toPublicBonus, type StoredBonus } from "./referralBonusStore";

type OutcomeValue = typeof referralOutcomeValueSchema._output;

export class ReferrerRecordUnverifiedError extends Error {
  constructor() { super("Verify your company email to view your referral record"); this.name = "ReferrerRecordUnverifiedError"; }
}

export type ReferrerRecordEventRow = { id: number; action: string; resultingStatus: string; actorUserId: number; createdAt: Date | string };
export type ReferrerRecordRequestRow = {
  id: number; status: string; jobSeekerId: number; referrerId: number | null;
  roleTitle: string; companyDomain: string; events: readonly ReferrerRecordEventRow[];
};

export type ReferrerRecordSource = {
  userId: number;
  now: Date;
  workEmailDomain: string;
  company: { id: number; slug: string; name: string; domains: string[] } | null;
  requests: readonly ReferrerRecordRequestRow[];
  /** Keyed by request id; only populated when the outcome switch is on. */
  outcomes: ReadonlyMap<number, ReferrerRecordOutcome>;
  /** Keyed by company domain; only populated when the bonus switch is on. */
  bonuses: ReadonlyMap<string, ReferrerRecordBonus>;
  companyNames: ReadonlyMap<string, string>;
  waitingPeople: number;
  outcomesEnabled: boolean;
  bonusEnabled: boolean;
};

const isoOf = (value: Date | string): string => {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date(0).toISOString();
};

/**
 * The requests this referrer accepted in the current acceptance epoch and that were marked Referred
 * (D-038): a real intro_made progress or seeker_confirmed_referred event after that epoch's acceptance.
 * A later step-back or lapse starts a new epoch and drops the request from this referrer's record.
 */
export function referredRequestsOf(userId: number, requests: readonly ReferrerRecordRequestRow[]): Array<{ request: ReferrerRecordRequestRow; referredAt: string; acceptEventId: number }> {
  const out: Array<{ request: ReferrerRecordRequestRow; referredAt: string; acceptEventId: number }> = [];
  for (const request of requests) {
    const events = [...request.events].sort((a, b) => a.id - b.id);
    const epoch = resolveReferralOutcomeEpoch(events);
    if (!epoch || epoch.acceptedReferrerUserId !== userId) continue;
    if (!hasReferralOutcomeReferredProof(events, epoch.acceptEventId)) continue;
    const proof = events.find(event => event.id > epoch.acceptEventId
      && (event.action === "seeker_confirmed_referred" || (event.action === "progress" && event.resultingStatus === "intro_made")));
    if (!proof) continue;
    out.push({ request, referredAt: isoOf(proof.createdAt), acceptEventId: epoch.acceptEventId });
  }
  return out.sort((a, b) => Date.parse(b.referredAt) - Date.parse(a.referredAt) || b.request.id - a.request.id);
}

/** Pure assembly of the strict response from plain rows; the route and loader never add fields here. */
export function buildReferrerRecord(source: ReferrerRecordSource): ReferrerRecordResponse {
  const referred = referredRequestsOf(source.userId, source.requests).slice(0, 100);
  const people: ReferrerRecordPerson[] = [];
  for (const { request, referredAt } of referred) {
    const state = referrerRecordStateOf(request.status);
    if (!state) continue;
    const domain = request.companyDomain.trim().toLowerCase();
    const outcome = source.outcomesEnabled ? source.outcomes.get(request.id) ?? null : null;
    const bonus = source.bonusEnabled ? source.bonuses.get(domain) ?? null : null;
    people.push({
      requestId: request.id,
      roleTitle: normalizeReferralRoleTitle(request.roleTitle) ?? "Referral",
      companyDomain: domain,
      companyName: source.companyNames.get(domain) ?? null,
      referredAt,
      state,
      outcome,
      bonus,
    });
  }
  return referrerRecordResponseSchema.parse({
    generatedAt: source.now.toISOString(),
    company: {
      domain: source.workEmailDomain.trim().toLowerCase(),
      name: source.company?.name ?? null,
      slug: source.company?.slug ?? null,
    },
    waiting: toPublicDemand(source.waitingPeople),
    people,
    outcomesEnabled: source.outcomesEnabled,
    bonusEnabled: source.bonusEnabled,
  });
}

export type ReferrerRecordLoaderDeps = {
  getVerifiedWorkEmailAccess: (userId: number) => Promise<{ workEmailDomain: string } | undefined>;
  loadRequests: (userId: number) => Promise<ReferrerRecordRequestRow[]>;
  readOutcome: (input: { requestId: number; actorUserId: number }) => Promise<{ ok: true; state: { partner: { value: OutcomeValue; updatedAt: string } | null } } | { ok: false }>;
  resolveCompany: (domain: string) => Promise<{ id: number; slug: string; name: string; domains: string[] } | undefined>;
  loadBonus: (companyId: number, now: Date) => Promise<StoredBonus | undefined>;
  loadDemand: (company: { slug: string; name: string; domains: string[] }, nowMs: number) => Promise<number>;
  outcomesEnabled: () => boolean;
  bonusEnabled: () => boolean;
};

const bonusPagesEnabled = () => process.env.BONUS_PAGES_ENABLED === "true";

async function loadRequestsFromDb(userId: number): Promise<ReferrerRecordRequestRow[]> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const rows = await db.select({
    id: referralRequests.id, status: referralRequests.status, jobSeekerId: referralRequests.jobSeekerId,
    referrerId: referralRequests.referrerId, title: jobs.title, referralRoleTitle: jobs.referralRoleTitle,
    companyDomain: jobs.company,
  }).from(referralRequests).innerJoin(jobs, eq(referralRequests.jobId, jobs.id))
    .where(eq(referralRequests.referrerId, userId)).orderBy(desc(referralRequests.updatedAt)).limit(200);
  const ids = rows.map(row => row.id);
  const events = ids.length === 0 ? [] : await db.select({
    id: referralTransitionEvents.id, referralRequestId: referralTransitionEvents.referralRequestId,
    action: referralTransitionEvents.action, resultingStatus: referralTransitionEvents.resultingStatus,
    actorUserId: referralTransitionEvents.actorUserId, createdAt: referralTransitionEvents.createdAt,
  }).from(referralTransitionEvents).where(inArray(referralTransitionEvents.referralRequestId, ids)).orderBy(asc(referralTransitionEvents.id));
  const byRequest = new Map<number, ReferrerRecordEventRow[]>();
  for (const event of events) {
    const list = byRequest.get(event.referralRequestId) ?? [];
    list.push({ id: event.id, action: event.action, resultingStatus: event.resultingStatus, actorUserId: event.actorUserId, createdAt: event.createdAt });
    byRequest.set(event.referralRequestId, list);
  }
  return rows.map(row => ({
    id: row.id, status: row.status, jobSeekerId: row.jobSeekerId, referrerId: row.referrerId,
    roleTitle: normalizeReferralRoleTitle(row.referralRoleTitle) ?? normalizeReferralRoleTitle(row.title) ?? "Referral",
    companyDomain: row.companyDomain, events: byRequest.get(row.id) ?? [],
  }));
}

async function resolveCompanyFromDb(domain: string): Promise<{ id: number; slug: string; name: string; domains: string[] } | undefined> {
  const db = await getDb();
  if (!db) throw new Error("Database unavailable");
  const normalized = domain.trim().toLowerCase();
  const [row] = await db.select({ id: companies.id, slug: companies.slug, name: companies.name })
    .from(companyDomains).innerJoin(companies, eq(companies.id, companyDomains.companyId))
    .where(and(eq(companyDomains.domain, normalized), eq(companies.status, "listed"))).limit(1);
  if (!row) return undefined;
  const siblings = await db.select({ domain: companyDomains.domain }).from(companyDomains).where(eq(companyDomains.companyId, row.id));
  return { id: row.id, slug: row.slug, name: row.name, domains: siblings.map(sibling => sibling.domain.trim().toLowerCase()).filter(Boolean) };
}

async function loadBonusFromDb(companyId: number, now: Date): Promise<StoredBonus | undefined> {
  const store = await defaultReferralBonusStore();
  return store?.getPublishedForCompany(companyId, now);
}

async function loadDemandFromDb(company: { slug: string; name: string; domains: string[] }, nowMs: number): Promise<number> {
  const rows = await loadCompanyDemand([company], nowMs);
  return rows[0]?.people ?? 0;
}

const defaultLoaderDeps = (): ReferrerRecordLoaderDeps => ({
  getVerifiedWorkEmailAccess,
  loadRequests: loadRequestsFromDb,
  readOutcome: input => readReferralOutcomes({ ...input, referrerSessionFresh: true }),
  resolveCompany: resolveCompanyFromDb,
  loadBonus: loadBonusFromDb,
  loadDemand: loadDemandFromDb,
  outcomesEnabled: () => REFERRAL_OUTCOMES_ENABLED,
  bonusEnabled: bonusPagesEnabled,
});

function bonusEntry(company: { slug: string; name: string; domains: string[] }, stored: StoredBonus, now: Date): ReferrerRecordBonus | null {
  if (stored.status !== "published" || !isFresh(stored.checkedAt, now) || !sourceHostAllowed(stored.sourceUrl, company.domains)) return null;
  const publicBonus: PublicBonus = toPublicBonus(stored);
  // D-099 data carries no structured payout period, so no payable date is invented.
  const payoutPeriodDays: number | null = null;
  return {
    companyName: company.name,
    companySlug: company.slug,
    amountMinor: publicBonus.amountMinor,
    currency: publicBonus.currency,
    upTo: publicBonus.upTo,
    scopeNote: publicBonus.scopeNote,
    sourceUrl: publicBonus.sourceUrl,
    sourceHost: publicBonus.sourceHost,
    checkedAt: publicBonus.checkedAt,
    payoutPeriodDays,
    payableBy: bonusPayableDate(publicBonus.checkedAt, payoutPeriodDays),
  };
}

/** Reads the record for one verified referrer; throws ReferrerRecordUnverifiedError without a verified work email. */
export async function getReferrerRecord(userId: number, now: Date = new Date(), overrides: Partial<ReferrerRecordLoaderDeps> = {}): Promise<ReferrerRecordResponse> {
  const deps = { ...defaultLoaderDeps(), ...overrides };
  const access = await deps.getVerifiedWorkEmailAccess(userId);
  if (!access) throw new ReferrerRecordUnverifiedError();
  const workEmailDomain = access.workEmailDomain.trim().toLowerCase();
  const requests = await deps.loadRequests(userId);
  const outcomesEnabled = deps.outcomesEnabled();
  const bonusEnabled = deps.bonusEnabled();
  const companyCache = new Map<string, { id: number; slug: string; name: string; domains: string[] } | undefined>();
  const resolve = async (domain: string) => {
    const key = domain.trim().toLowerCase();
    if (!companyCache.has(key)) companyCache.set(key, await deps.resolveCompany(key));
    return companyCache.get(key);
  };
  const verifiedCompany = await resolve(workEmailDomain);
  const referred = referredRequestsOf(userId, requests);
  const outcomes = new Map<number, ReferrerRecordOutcome>();
  if (outcomesEnabled) {
    for (const { request } of referred) {
      try {
        const result = await deps.readOutcome({ requestId: request.id, actorUserId: userId });
        if (result.ok && result.state.partner) outcomes.set(request.id, { value: result.state.partner.value, updatedAt: result.state.partner.updatedAt });
      } catch { /* one unreadable outcome never hides the rest of the record */ }
    }
  }
  const bonuses = new Map<string, ReferrerRecordBonus>();
  const companyNames = new Map<string, string>();
  if (bonusEnabled) {
    for (const { request } of referred) {
      const domain = request.companyDomain.trim().toLowerCase();
      if (companyNames.has(domain) || bonuses.has(domain)) continue;
      const company = await resolve(domain);
      if (!company) continue;
      companyNames.set(domain, company.name);
      const stored = await deps.loadBonus(company.id, now);
      if (!stored) continue;
      const entry = bonusEntry(company, stored, now);
      if (entry) bonuses.set(domain, entry);
    }
  }
  const waitingPeople = verifiedCompany
    ? await deps.loadDemand({ slug: verifiedCompany.slug, name: verifiedCompany.name, domains: verifiedCompany.domains }, now.getTime())
    : 0;
  return buildReferrerRecord({
    userId, now, workEmailDomain, company: verifiedCompany ?? null, requests, outcomes, bonuses, companyNames, waitingPeople, outcomesEnabled, bonusEnabled,
  });
}

type ActivityInput = { actorUserId?: number; action: string; outcome: "success" | "failure" | "denied"; resourceType?: string; metadata?: Record<string, string | number | boolean | null | undefined> };
export type ReferrerRecordRouteDeps = {
  resolveIdentity: (req: Request) => Promise<{ account: { id: number } } | undefined>;
  loadRecord?: (userId: number, now: Date) => Promise<ReferrerRecordResponse>;
  recordActivity?: (input: ActivityInput) => void | Promise<void>;
  now?: () => Date;
};

export function registerReferrerRecordRoutes(app: Express, deps: ReferrerRecordRouteDeps): void {
  const record = (input: ActivityInput) => { try { void Promise.resolve(deps.recordActivity?.(input)).catch(() => undefined); } catch { /* logging never breaks the request */ } };
  // The literal path is pinned by referrerSessionGate.test.ts; shared/referrerRecord.ts pins the same string for clients.
  app.get("/api/referrer/record", async (req: Request, res: Response) => {
    res.set("Cache-Control", "private, no-store");
    try {
      const identity = await deps.resolveIdentity(req);
      if (!identity) return res.status(401).json({ error: "Sign in with your work email to see your referral record" });
      const now = (deps.now ?? (() => new Date()))();
      const load = deps.loadRecord ?? ((userId: number, at: Date) => getReferrerRecord(userId, at));
      const recordBody = await load(identity.account.id, now);
      const parsed = referrerRecordResponseSchema.parse(recordBody);
      record({ actorUserId: identity.account.id, action: "referrer_record.viewed", outcome: "success", resourceType: "referrer_record", metadata: { people: parsed.people.length, waiting: parsed.waiting.state } });
      res.json(parsed);
    } catch (error) {
      if (error instanceof ReferrerRecordUnverifiedError) return res.status(403).json({ error: "Verify your company email to view your referral record" });
      res.status(500).json({ error: "We could not load your referral record" });
    }
  });
}
