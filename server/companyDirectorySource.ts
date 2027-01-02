// Read side of the company directory: where rows come from. Production reads
// MySQL; a database-less local dev server reads the deterministic launch
// seed (nobody is open, because no referrer can be verified without a
// database). Production without a database fails loudly instead of serving
// stale or invented availability.
import { and, asc, count, eq, inArray, isNotNull } from "drizzle-orm";
import { canonicalPeople, companies, companyDomains, profiles, referralAvailabilitySlots, users } from "../drizzle/schema";
import type { CompanyStatus } from "../shared/companies";
import { ENV } from "./_core/env";
import { LAUNCH_COMPANY_SEED } from "../shared/companyDirectorySeed";
import { getDb } from "./db";

export class CompanyDirectoryUnavailableError extends Error {
  constructor() { super("The company directory is unavailable right now"); this.name = "CompanyDirectoryUnavailableError"; }
}

export type CompanyRecord = { id: number; slug: string; name: string; initials: string; industry: string; location: string; functions: string; blurb: string; status: CompanyStatus; sortOrder: number; updatedAt: Date };
export type CompanyDomainRecord = { companyId: number; domain: string; isPrimary: boolean };
/** Read only to derive a yes/no availability flag; never serialized. The shape lives in referrerAvailability.ts (D-062). */
import type { ReferrerCandidate } from "./referrerAvailability";
export type { ReferrerCandidate } from "./referrerAvailability";

/** One registered domain and the company that owns it, for a caller that holds domains rather than ids. */
export type CompanyIdentityRow = { domain: string; slug: string; name: string; initials: string };

export type CompanyDirectorySource = {
  loadCompanies(): Promise<CompanyRecord[]>;
  loadDomains(): Promise<CompanyDomainRecord[]>;
  /**
   * PERF-referral-access-2300 (owner, 28 Dec 2026): the targeted read for a caller that needs a name for a handful of
   * domains. `resolveIdentities` used to answer it by reading both directory tables in full and sorting them - 875
   * companies to turn one work-email domain into a name, 2.3 s for a 117-byte answer on /api/company-referrals/access.
   * Optional so a source that predates it keeps working: `resolveIdentities` falls back to the two full reads rather
   * than failing, and a test holds that fallback.
   */
  loadIdentities?(domains: readonly string[]): Promise<CompanyIdentityRow[]>;
  /**
   * COLD-company-seo-slug (owner, 2 Jan 2027): the targeted read for a caller that holds one slug and needs that
   * company plus its domains. `loadCompanies` + `loadDomains` read every company and every domain to answer it -
   * 875 companies and 2.3 s for the same question on /api/company-referrals/access before loadIdentities existed -
   * and on a process that has just started there is no cached directory to answer from at all, which is the read
   * that answers 503 on a page Google indexes. Both reads here are indexed: companies.slug is unique, and
   * company_domains.companyId is indexed, so this is a lookup per table rather than a scan.
   * Optional so a source that predates it keeps working: the caller falls back to the full reads.
   */
  loadSlug?(slug: string): Promise<{ company: CompanyRecord; domains: CompanyDomainRecord[] } | null>;
  loadReferrerCandidates(domains: readonly string[]): Promise<ReferrerCandidate[]>;
  loadAllocatedSlotCounts(userIds: readonly number[]): Promise<ReadonlyMap<number, number>>;
};

type Db = NonNullable<Awaited<ReturnType<typeof getDb>>>;

export function drizzleCompanySource(db: Db): CompanyDirectorySource {
  return {
    loadCompanies: () => db.select({ id: companies.id, slug: companies.slug, name: companies.name, initials: companies.initials, industry: companies.industry, location: companies.location, functions: companies.functions, blurb: companies.blurb, status: companies.status, sortOrder: companies.sortOrder, updatedAt: companies.updatedAt }).from(companies).orderBy(asc(companies.sortOrder), asc(companies.name)),
    loadDomains: () => db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain, isPrimary: companyDomains.isPrimary }).from(companyDomains).orderBy(asc(companyDomains.id)),
    async loadIdentities(domains) {
      if (domains.length === 0) return [];
      // company_domains.domain is unique-indexed and companies.id is its primary key, so this is a lookup per domain.
      return db.select({ domain: companyDomains.domain, slug: companies.slug, name: companies.name, initials: companies.initials })
        .from(companyDomains)
        .innerJoin(companies, eq(companies.id, companyDomains.companyId))
        .where(inArray(companyDomains.domain, [...domains]));
    },
    async loadSlug(slug) {
      const [company] = await db.select({ id: companies.id, slug: companies.slug, name: companies.name, initials: companies.initials, industry: companies.industry, location: companies.location, functions: companies.functions, blurb: companies.blurb, status: companies.status, sortOrder: companies.sortOrder, updatedAt: companies.updatedAt })
        .from(companies).where(eq(companies.slug, slug)).limit(1);
      if (!company) return null;
      const domains = await db.select({ companyId: companyDomains.companyId, domain: companyDomains.domain, isPrimary: companyDomains.isPrimary })
        .from(companyDomains).where(eq(companyDomains.companyId, company.id)).orderBy(asc(companyDomains.id));
      return { company, domains };
    },
    async loadReferrerCandidates(domains) {
      if (domains.length === 0) return [];
      return db.select({ userId: profiles.userId, accountType: profiles.accountType, workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt, workEmailBouncedAt: profiles.workEmailBouncedAt, paused: profiles.paused, referralCapacity: profiles.referralCapacity, userSuspended: users.suspended, personSuspended: canonicalPeople.suspended })
        .from(profiles)
        .innerJoin(users, eq(users.id, profiles.userId))
        .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
        .where(and(eq(profiles.accountType, "referrer"), isNotNull(profiles.workEmailVerifiedAt), inArray(profiles.workEmailDomain, [...domains])));
    },
    async loadAllocatedSlotCounts(userIds) {
      if (userIds.length === 0) return new Map();
      const rows = await db.select({ referrerId: referralAvailabilitySlots.referrerId, allocated: count() }).from(referralAvailabilitySlots)
        .where(and(eq(referralAvailabilitySlots.status, "allocated"), inArray(referralAvailabilitySlots.referrerId, [...userIds])))
        .groupBy(referralAvailabilitySlots.referrerId);
      return new Map(rows.map(row => [row.referrerId, Number(row.allocated)]));
    },
  };
}

const SEED_UPDATED_AT = new Date("2026-10-13T00:00:00.000Z");

/** The launch seed as directory rows: the database-less dev fallback and a test fixture. */
export function seedCompanySource(): CompanyDirectorySource {
  const records: CompanyRecord[] = LAUNCH_COMPANY_SEED.map((seed, index) => ({ id: index + 1, slug: seed.slug, name: seed.name, initials: seed.initials, industry: seed.industry, location: seed.location, functions: JSON.stringify(seed.functions), blurb: seed.blurb, status: "listed", sortOrder: seed.sortOrder, updatedAt: SEED_UPDATED_AT }));
  const domains: CompanyDomainRecord[] = LAUNCH_COMPANY_SEED.flatMap((seed, index) => seed.domains.map((domain, position) => ({ companyId: index + 1, domain, isPrimary: position === 0 })));
  return {
    loadCompanies: async () => records.map(record => ({ ...record })),
    loadDomains: async () => domains.map(domain => ({ ...domain })),
    loadIdentities: async (wanted) => {
      const byId = new Map(records.map(record => [record.id, record]));
      return domains.filter(row => wanted.includes(row.domain)).flatMap(row => {
        const record = byId.get(row.companyId);
        return record ? [{ domain: row.domain, slug: record.slug, name: record.name, initials: record.initials }] : [];
      });
    },
    loadSlug: async slug => {
      const index = records.findIndex(record => record.slug === slug);
      if (index === -1) return null;
      return { company: { ...records[index] }, domains: domains.filter(row => row.companyId === records[index].id).map(row => ({ ...row })) };
    },
    loadReferrerCandidates: async () => [],
    loadAllocatedSlotCounts: async () => new Map(),
  };
}

/**
 * The live source for this process, or an explicit unavailable error in production. The scheduled jobs pass
 * `getJobDb` (POOL-split: job reads use their own pool, never the request pool a visitor is waiting on).
 */
export async function resolveCompanySource(getDatabase: typeof getDb = getDb): Promise<CompanyDirectorySource> {
  const db = await getDatabase();
  if (db) return drizzleCompanySource(db);
  if (ENV.isProduction) throw new CompanyDirectoryUnavailableError();
  return seedCompanySource();
}
