// SEO-company-backend (D-430/D-537): the company directory as the company SEO pages read it. Every lookup,
// refresh completion and publication re-reads the complete directory (hidden rows included), so a stored
// snapshot is never identity authority. Presence and demand are joined fresh on read and never stored;
// a failed optional read is "unknown"/omitted, never a zero.
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { companies, companyDomains, companySeoSnapshots } from "../drizzle/schema";
import { COMPANY_DEMAND_PUBLIC_ENABLED, toPublicDemand, type DemandCompany, type PublicDemand } from "../shared/companyDemand";
import { companySeoDirectoryRecordSchema, normalizeCompanySeoDomain, type CompanySeoDirectoryRecord } from "../shared/companySeo";
import { isJoinedReferrer } from "./companyDirectory";
import type { CompanyDirectorySource, CompanyDomainRecord, CompanyRecord } from "./companyDirectorySource";
import type { getDb } from "./db";

/** A directory company the SEO pages may describe: its stored slug, display name and normalized domains. */
export type CompanySeoDirectoryCompany = {
  id: number; slug: string; name: string; primaryDomain: string; domains: readonly string[]; status: "listed" | "hidden";
};
export type CompanySeoDirectoryView = {
  /** The complete directory, hidden rows included, for resolveCompanySeoIdentity. */
  records: readonly CompanySeoDirectoryRecord[];
  bySlug: ReadonlyMap<string, CompanySeoDirectoryCompany>;
};

/** Primary first, normalized, unique; a company without a valid primary domain is left out, never guessed. */
export function buildCompanySeoDirectory(rows: readonly CompanyRecord[], domains: readonly CompanyDomainRecord[]): CompanySeoDirectoryView {
  const records: CompanySeoDirectoryRecord[] = [];
  const bySlug = new Map<string, CompanySeoDirectoryCompany>();
  // One pass over the domains, in their stored order, instead of one full scan per company.
  const domainsByCompany = new Map<number, CompanyDomainRecord[]>();
  for (const domain of domains) {
    const companyId = domain.companyId;
    const own = domainsByCompany.get(companyId);
    if (own) own.push(domain);
    else domainsByCompany.set(companyId, [domain]);
  }
  for (const company of rows) {
    const own = [...(domainsByCompany.get(company.id) ?? [])]
      .sort((left, right) => Number(right.isPrimary) - Number(left.isPrimary))
      .map(domain => normalizeCompanySeoDomain(domain.domain))
      .filter((domain): domain is string => domain !== null);
    const unique = Array.from(new Set(own));
    const [primary, ...aliases] = unique;
    if (!primary) continue;
    const status = company.status === "listed" ? "listed" : "hidden";
    const parsed = companySeoDirectoryRecordSchema.safeParse({ slug: company.slug, primaryDomain: primary, aliasDomains: aliases.slice(0, 50), status });
    if (!parsed.success) continue;
    records.push(parsed.data);
    bySlug.set(company.slug, { id: company.id, slug: company.slug, name: company.name, primaryDomain: primary, domains: unique, status });
  }
  return { records, bySlug };
}

export async function loadCompanySeoDirectory(source: Pick<CompanyDirectorySource, "loadCompanies" | "loadDomains">): Promise<CompanySeoDirectoryView> {
  const [rows, domains] = await Promise.all([source.loadCompanies(), source.loadDomains()]);
  return buildCompanySeoDirectory(rows, domains);
}

export type CompanySeoPresence = "present" | "none" | "unknown";
export type CompanySeoPresenceReader = (domains: readonly string[]) => Promise<CompanySeoPresence>;

/**
 * D-360 (5)/D-363 through the directory's own predicate: a verified, unsuspended referrer who joined at one of
 * these exact domains means present, paused or full included. Any read failure is "unknown", never "none".
 */
export function createCompanySeoPresence(loadCandidates: CompanyDirectorySource["loadReferrerCandidates"]): CompanySeoPresenceReader {
  return async domains => {
    const wanted = Array.from(new Set(domains));
    if (wanted.length === 0) return "unknown";
    try {
      const candidates = await loadCandidates(wanted);
      return candidates.some(candidate => wanted.some(domain => isJoinedReferrer(candidate, domain))) ? "present" : "none";
    } catch {
      return "unknown";
    }
  };
}

export type CompanySeoDemandReader = (company: DemandCompany, nowMs: number) => Promise<PublicDemand | undefined>;

/** Listed-company detail only (D-086): the existing distinct-person count through toPublicDemand; failure omits it. */
export function createCompanySeoDemand(
  loadDemand: (companies: readonly DemandCompany[], nowMs: number) => Promise<Array<{ slug: string; people: number }>>,
  enabled: boolean = COMPANY_DEMAND_PUBLIC_ENABLED,
): CompanySeoDemandReader {
  return async (company, nowMs) => {
    if (!enabled) return undefined;
    try {
      const [count] = await loadDemand([company], nowMs);
      return toPublicDemand(count?.slug === company.slug ? count.people : 0);
    } catch {
      return undefined;
    }
  };
}

/**
 * Listed companies' primary domains that have no inventory row yet, so the scheduled refresh reaches a directory
 * company before anyone opens its page. One bounded left join, binary domain order.
 */
export function createMysqlUninventoriedDirectoryDomains(getDatabase: typeof getDb): (limit: number) => Promise<string[]> {
  return async limit => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 25) throw new RangeError("limit must be 1..25");
    const db = await getDatabase();
    if (!db) throw new Error("Company SEO directory unavailable");
    const rows = await db.select({ domain: companyDomains.domain })
      .from(companyDomains)
      .innerJoin(companies, eq(companies.id, companyDomains.companyId))
      .leftJoin(companySeoSnapshots, sql`${companySeoSnapshots.domain} = ${companyDomains.domain}`)
      .where(and(eq(companies.status, "listed"), eq(companyDomains.isPrimary, true), isNull(companySeoSnapshots.domain)))
      .orderBy(asc(companyDomains.domain))
      .limit(limit);
    return Array.from(new Set(rows.map(row => normalizeCompanySeoDomain(row.domain)).filter((domain): domain is string => domain !== null)));
  };
}
