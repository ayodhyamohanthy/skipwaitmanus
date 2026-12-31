// KEYWORD-demand (owner, 23 Dec 2026): the durable record behind "refer me here" at a company with no
// referrer yet, and the admin ranking that turns it into "recruit the first referrer here".
//
// No new table: the row is an operational activity row (actorUserId, action, resourceId = company slug,
// metadata = source and role link), which is what this repo already uses for exactly this kind of
// request-level fact. Idempotent per person and company: saying it twice answers the same and counts once.
// Nothing here is public. There is no counter on any seeker-facing page; only an admin can read the ranking.
import type { Express, Request, Response } from "express";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { canonicalPeople, companies, companyDomains, operationalActivityLogs, profiles, users } from "../drizzle/schema";
import { isSandboxAccount } from "../shared/sandboxRequests";
import { getDb } from "./db";
import { isJoinedReferrer } from "./companyDirectory";
import { outcomeOperatorDomains } from "./companyOutcomeCounts";
import {
  ADMIN_COMPANY_REFERRAL_DEMAND_PATH, COMPANY_REFERRAL_DEMAND_PATH,
  adminCompanyReferralDemandResponseSchema, companyReferralDemandInputSchema, companyReferralDemandMessage,
  companyReferralDemandResponseSchema, type AdminCompanyReferralDemandRow,
} from "../shared/companyReferralDemand";

export const COMPANY_REFERRAL_DEMAND_ACTION = "company_referral_demand.request";
export const COMPANY_REFERRAL_DEMAND_RESOURCE = "company_referral_demand";
const MAX_RANKED = 200;
const DEFAULT_RANKED = 50;

export type CompanyReferralDemandIdentity = { account: { id: number; role?: string } };
export type CompanyReferralDemandActivity = {
  actorUserId: number;
  action: string;
  outcome: "success";
  resourceType: string;
  resourceId: string;
  metadata: Record<string, string | number | boolean | null | undefined>;
};

export interface CompanyReferralDemandStore {
  /** True when this person already asked about this company: nothing is written and nothing is counted twice. */
  record(input: { userId: number; companySlug: string; companyName: string; source: string; roleUrl?: string }): Promise<{ alreadySaved: boolean }>;
  ranked(limit: number): Promise<AdminCompanyReferralDemandRow[]>;
}

export type CompanyReferralDemandRouteDeps = {
  resolveIdentity: (req: Request) => Promise<CompanyReferralDemandIdentity | undefined | null>;
  store: CompanyReferralDemandStore;
  /** Off answers 404 before identity, body parsing or storage work, the same shape as the other switches. */
  enabled?: () => boolean;
  reportError?: (error: Error, context: { route: string; failure: string }) => void;
};

function iso(value: Date | string | null): string {
  if (value === null) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

/** A display name for the confirmation sentence when the caller did not send one: never a claim, just the slug. */
function displayName(slug: string, given?: string): string {
  const clean = (given ?? "").trim().slice(0, 80);
  if (clean) return clean;
  return slug.split("-").filter(Boolean).map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

/** D-36000000: one referrer profile the joined-referrer selection reads; the same fields the directory's candidate loader reads. */
export type CompanyReferralDemandEmployee = {
  accountType?: string | null;
  workEmailDomain?: string | null;
  workEmailVerifiedAt?: Date | null;
  workEmailBouncedAt?: Date | string | null;
  paused?: boolean | null;
  referralCapacity?: number | null;
  userSuspended?: boolean | null;
  personSuspended?: boolean | null;
  accountEmail?: string | null;
};

export type CompanyReferralDemandCompany = { slug: string; domains: readonly string[] };

function normalizedDomain(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

/**
 * D-36000000: slugs of wished companies that currently have a joined verified referrer, by the directory's
 * own `isJoinedReferrer` rule — a verified employee on one of the company's exact registered domains
 * (D-828), reverify-current (D-494), neither the account nor the canonical person suspended; pause and
 * capacity do not matter (D-360 (5), D-363). Operator and sandbox domains and sandbox accounts never count.
 * Pure so the rule is pinned without a database.
 */
export function joinedDemandCompanySlugs(input: {
  companies: readonly CompanyReferralDemandCompany[];
  employees: readonly CompanyReferralDemandEmployee[];
  nowMs?: number;
  operatorDomains?: readonly string[];
}): Set<string> {
  const nowMs = input.nowMs ?? Date.now();
  const operator = (input.operatorDomains ?? outcomeOperatorDomains()).map(domain => domain.trim().toLowerCase()).filter(Boolean);
  const excludedDomain = (domain: string) => operator.some(entry => domain === entry || domain.endsWith(`.${entry}`));
  const slugsByDomain = new Map<string, Set<string>>();
  for (const company of input.companies) {
    const slug = company.slug.trim().toLowerCase();
    if (!slug) continue;
    for (const raw of company.domains) {
      const domain = normalizedDomain(raw);
      if (!domain || excludedDomain(domain)) continue;
      const slugs = slugsByDomain.get(domain) ?? new Set<string>();
      slugs.add(slug);
      slugsByDomain.set(domain, slugs);
    }
  }
  const joined = new Set<string>();
  for (const employee of input.employees) {
    if (isSandboxAccount(employee.accountEmail)) continue;
    const domain = normalizedDomain(employee.workEmailDomain);
    if (!domain || excludedDomain(domain)) continue;
    const slugs = slugsByDomain.get(domain);
    if (!slugs || !isJoinedReferrer(employee, domain, nowMs)) continue;
    slugs.forEach(slug => joined.add(slug));
  }
  return joined;
}

/** D-36000000: drops every row whose company has a joined verified referrer, keeping the ranking order. */
export function excludeJoinedDemandRows<T extends { companySlug: string }>(rows: readonly T[], joinedSlugs: ReadonlySet<string>): T[] {
  const joined = new Set(Array.from(joinedSlugs, slug => slug.trim().toLowerCase()));
  return rows.filter(row => !joined.has(row.companySlug.trim().toLowerCase()));
}

/** D-300000000: one account behind a wish row, joined from users and its canonical person. */
export type CompanyReferralDemandActor = {
  userId: number;
  email?: string | null;
  role?: string | null;
  suspended?: boolean | null;
  canonicalPersonId?: number | null;
  personSuspended?: boolean | null;
};

/** D-300000000: one joined wish row, plain so the ranking selection is pinned without a database. */
export type CompanyReferralDemandWishRow = {
  companySlug?: string | null;
  createdAt?: Date | string | null;
  actor?: CompanyReferralDemandActor | null;
};

function normalizedDomains(operatorDomains: readonly string[]): string[] {
  return operatorDomains.map(domain => domain.trim().toLowerCase()).filter(Boolean);
}

/**
 * D-300000000 / D-086 (2) / D-710: a wish counts only when its account is a real seeker. The fixed
 * sandbox account, an admin account, a suspended account or canonical person, a missing or unusable
 * email and an operator domain are never demand on this ranking.
 */
export function isRealDemandActor(
  actor: CompanyReferralDemandActor | null | undefined,
  operatorDomains: readonly string[] = outcomeOperatorDomains(),
): boolean {
  if (!actor) return false;
  if (!Number.isSafeInteger(actor.userId) || actor.userId <= 0) return false;
  const email = (actor.email ?? "").trim().toLowerCase();
  const at = email.lastIndexOf("@");
  if (at <= 0 || at === email.length - 1 || /\s/.test(email)) return false;
  if (isSandboxAccount(email)) return false;
  if ((actor.role ?? "").trim().toLowerCase() === "admin") return false;
  if (actor.suspended === true || actor.personSuspended === true) return false;
  const domain = email.slice(at + 1);
  return !normalizedDomains(operatorDomains).some(entry => domain === entry || domain.endsWith(`.${entry}`));
}

/** D-300000000: the person behind a wish: the canonical person when known, the login account otherwise. */
export function demandActorPersonKey(actor: Pick<CompanyReferralDemandActor, "userId" | "canonicalPersonId">): number {
  return actor.canonicalPersonId ?? actor.userId;
}

function timeMs(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * D-300000000: the admin wish-demand ranking over joined wish rows: real-demand actors only, one count
 * per canonical person, `seekers desc`, with the limit applied after the eligibility and person-key rules.
 */
export function rankRealDemandRows(
  rows: readonly CompanyReferralDemandWishRow[],
  limit: number,
  operatorDomains: readonly string[] = outcomeOperatorDomains(),
): AdminCompanyReferralDemandRow[] {
  const operators = normalizedDomains(operatorDomains);
  const byCompany = new Map<string, { people: Set<number>; firstMs: number | null; lastMs: number | null; firstAskedAt: string; lastAskedAt: string }>();
  for (const row of rows) {
    if (!row.companySlug) continue;
    const actor = row.actor;
    if (!actor || !isRealDemandActor(actor, operators)) continue;
    let entry = byCompany.get(row.companySlug);
    if (!entry) {
      entry = { people: new Set<number>(), firstMs: null, lastMs: null, firstAskedAt: "", lastAskedAt: "" };
      byCompany.set(row.companySlug, entry);
    }
    entry.people.add(demandActorPersonKey(actor));
    const ms = timeMs(row.createdAt);
    if (ms !== null) {
      if (entry.firstMs === null || ms < entry.firstMs) {
        entry.firstMs = ms;
        entry.firstAskedAt = iso(row.createdAt ?? null);
      }
      if (entry.lastMs === null || ms > entry.lastMs) {
        entry.lastMs = ms;
        entry.lastAskedAt = iso(row.createdAt ?? null);
      }
    }
  }
  return Array.from(byCompany, ([companySlug, entry]) => ({
    companySlug,
    seekers: entry.people.size,
    firstAskedAt: entry.firstAskedAt,
    lastAskedAt: entry.lastAskedAt,
  }))
    .sort((left, right) => right.seekers - left.seekers)
    .slice(0, limit);
}

export async function createDrizzleCompanyReferralDemandStore(): Promise<CompanyReferralDemandStore> {
  const db = await getDb();
  if (!db) throw new Error("database unavailable");
  return {
    async record({ userId, companySlug, companyName, source, roleUrl }) {
      const existing = await db.select({ id: operationalActivityLogs.id }).from(operationalActivityLogs)
        .where(and(
          eq(operationalActivityLogs.action, COMPANY_REFERRAL_DEMAND_ACTION),
          eq(operationalActivityLogs.resourceId, companySlug),
          eq(operationalActivityLogs.actorUserId, userId),
        ))
        .limit(1);
      if (existing.length > 0) return { alreadySaved: true };
      await db.insert(operationalActivityLogs).values({
        actorUserId: userId,
        action: COMPANY_REFERRAL_DEMAND_ACTION,
        outcome: "success",
        resourceType: COMPANY_REFERRAL_DEMAND_RESOURCE,
        resourceId: companySlug,
        metadata: JSON.stringify({ source, roleUrl: roleUrl ?? null, companyName }),
      });
      return { alreadySaved: false };
    },
    async ranked(limit) {
      // D-300000000: count only real demand accounts, keyed by canonical person when known.
      const rows = await db.select({
        companySlug: operationalActivityLogs.resourceId,
        createdAt: operationalActivityLogs.createdAt,
        userId: operationalActivityLogs.actorUserId,
        email: users.email,
        role: users.role,
        suspended: users.suspended,
        canonicalPersonId: users.canonicalPersonId,
        personSuspended: canonicalPeople.suspended,
      })
        .from(operationalActivityLogs)
        .innerJoin(users, eq(users.id, operationalActivityLogs.actorUserId))
        .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
        .where(eq(operationalActivityLogs.action, COMPANY_REFERRAL_DEMAND_ACTION));
      const rankedRows = rankRealDemandRows(rows.map(row => ({
        companySlug: row.companySlug,
        createdAt: row.createdAt,
        actor: {
          userId: row.userId ?? 0,
          email: row.email,
          role: row.role,
          suspended: row.suspended,
          canonicalPersonId: row.canonicalPersonId,
          personSuspended: row.personSuspended,
        },
      })), rows.length);
      if (rankedRows.length === 0) return [];
      // D-36000000: the ranking is "no verified employee yet", so a wished company whose verified employee
      // has joined leaves the list (the same rule the directory's referrerPresence uses). The listed
      // directory are small bounded reads, so the selection never puts every wished slug in one IN list.
      const slugs = new Set(rankedRows.map(row => row.companySlug.trim().toLowerCase()).filter(Boolean));
      const companyRows = slugs.size === 0 ? [] : (await db.select({ id: companies.id, slug: companies.slug })
        .from(companies)
        .where(eq(companies.status, "listed")))
        .filter(row => slugs.has(row.slug.trim().toLowerCase()));
      const companyIds = companyRows.map(row => row.id);
      const domainRows = companyIds.length === 0 ? [] : await db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain })
        .from(companyDomains)
        .where(inArray(companyDomains.companyId, companyIds));
      const companyFacts: CompanyReferralDemandCompany[] = companyRows.map(row => ({
        slug: row.slug,
        domains: domainRows.filter(domain => domain.companyId === row.id).map(domain => domain.domain),
      }));
      const allDomains = Array.from(new Set(companyFacts.flatMap(company => company.domains.map(normalizedDomain)).filter(Boolean)));
      const employees = allDomains.length === 0 ? [] : await db.select({
        accountType: profiles.accountType,
        workEmailDomain: profiles.workEmailDomain,
        workEmailVerifiedAt: profiles.workEmailVerifiedAt,
        workEmailBouncedAt: profiles.workEmailBouncedAt,
        paused: profiles.paused,
        referralCapacity: profiles.referralCapacity,
        userSuspended: users.suspended,
        personSuspended: canonicalPeople.suspended,
        accountEmail: users.email,
      })
        .from(profiles)
        .innerJoin(users, eq(users.id, profiles.userId))
        .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
        .where(and(
          eq(profiles.accountType, "referrer"),
          isNotNull(profiles.workEmailVerifiedAt),
          inArray(profiles.workEmailDomain, allDomains),
        ));
      const joinedSlugs = companyFacts.length === 0 ? new Set<string>() : joinedDemandCompanySlugs({ companies: companyFacts, employees });
      return excludeJoinedDemandRows(rankedRows, joinedSlugs).slice(0, limit);
    },
  };
}

/**
 * Registration runs at boot and must not await a database. The store is built on first use, and a failed
 * build answers the same 503 the store itself would.
 */
export function createLazyCompanyReferralDemandStore(): CompanyReferralDemandStore {
  let inner: Promise<CompanyReferralDemandStore> | undefined;
  const load = () => (inner ??= createDrizzleCompanyReferralDemandStore());
  return {
    record: async input => (await load()).record(input),
    ranked: async limit => (await load()).ranked(limit),
  };
}

function noStore(res: Response): void {
  res.set("Cache-Control", "private, no-store");
}

export function registerCompanyReferralDemandRoutes(app: Express, deps: CompanyReferralDemandRouteDeps): void {
  const enabled = deps.enabled ?? (() => true);
  const report = deps.reportError ?? ((error: Error, context: { route: string; failure: string }) => {
    void error; void context;
  });

  app.post(COMPANY_REFERRAL_DEMAND_PATH, async (req, res) => {
    noStore(res);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    let identity: CompanyReferralDemandIdentity | undefined | null = null;
    try { identity = await deps.resolveIdentity(req); } catch (error) {
      report(error as Error, { route: COMPANY_REFERRAL_DEMAND_PATH, failure: "identity" });
      return res.status(503).json({ error: "We could not save that right now. Please try again." });
    }
    if (!identity) return res.status(401).json({ error: "Sign in to save this." });
    const parsed = companyReferralDemandInputSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Pick a company first." });
    const companyName = displayName(parsed.data.companySlug, parsed.data.companyName);
    try {
      const { alreadySaved } = await deps.store.record({
        userId: identity.account.id,
        companySlug: parsed.data.companySlug,
        companyName,
        source: parsed.data.source,
        roleUrl: parsed.data.roleUrl,
      });
      const payload = companyReferralDemandResponseSchema.parse({
        companySlug: parsed.data.companySlug,
        alreadySaved,
        message: companyReferralDemandMessage(companyName),
      });
      return res.status(200).json(payload);
    } catch (error) {
      report(error as Error, { route: COMPANY_REFERRAL_DEMAND_PATH, failure: "store" });
      return res.status(503).json({ error: "We could not save that right now. Please try again." });
    }
  });

  app.get(ADMIN_COMPANY_REFERRAL_DEMAND_PATH, async (req, res) => {
    noStore(res);
    if (!enabled()) return res.status(404).json({ error: "Not found" });
    let identity: CompanyReferralDemandIdentity | undefined | null = null;
    try { identity = await deps.resolveIdentity(req); } catch (error) {
      report(error as Error, { route: ADMIN_COMPANY_REFERRAL_DEMAND_PATH, failure: "identity" });
      return res.status(503).json({ error: "We could not load that right now." });
    }
    if (!identity) return res.status(401).json({ error: "Sign in first." });
    if (identity.account.role !== "admin") return res.status(403).json({ error: "Not allowed." });
    const raw = Number((req.query as { limit?: string }).limit ?? DEFAULT_RANKED);
    const limit = Number.isFinite(raw) ? Math.min(Math.max(Math.trunc(raw), 1), MAX_RANKED) : DEFAULT_RANKED;
    try {
      const companies = await deps.store.ranked(limit);
      return res.status(200).json(adminCompanyReferralDemandResponseSchema.parse({ companies }));
    } catch (error) {
      report(error as Error, { route: ADMIN_COMPANY_REFERRAL_DEMAND_PATH, failure: "store" });
      return res.status(503).json({ error: "We could not load that right now." });
    }
  });
}
