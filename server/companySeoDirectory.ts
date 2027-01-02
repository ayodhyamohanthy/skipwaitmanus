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
  const domainsByCompany = new Map<number, CompanyDomainRecord[]>();
  for (const domain of domains) {
    const own = domainsByCompany.get(domain.companyId);
    if (own) own.push(domain);
    else domainsByCompany.set(domain.companyId, [domain]);
  }
  const records: CompanySeoDirectoryRecord[] = [];
  const bySlug = new Map<string, CompanySeoDirectoryCompany>();
  for (const company of rows) {
    const own = (domainsByCompany.get(company.id) ?? [])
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

/**
 * COLD-company-seo-slug (owner, 2 Jan 2027): one company by slug, built by the same builder the warm path uses, so
 * the primary-domain choice, normalization, listing status and "no valid primary domain means no page" rules cannot
 * drift between the two paths. Returns null when the source cannot answer by slug or the slug is not a company: a
 * caller that gets null keeps whatever it would have answered without this read, and never invents identity.
 */
export async function loadCompanySeoSlugCompany(source: Pick<CompanyDirectorySource, "loadSlug">, slug: string): Promise<CompanySeoDirectoryCompany | null> {
  if (!source.loadSlug) return null;
  const found = await source.loadSlug(slug);
  if (!found) return null;
  return buildCompanySeoDirectory([found.company], found.domains).bySlug.get(found.company.slug) ?? null;
}

export async function loadCompanySeoDirectory(source: Pick<CompanyDirectorySource, "loadCompanies" | "loadDomains">): Promise<CompanySeoDirectoryView> {
  const [rows, domains] = await Promise.all([source.loadCompanies(), source.loadDomains()]);
  return buildCompanySeoDirectory(rows, domains);
}

export type CompanySeoPresence = "present" | "none" | "unknown";
export type CompanySeoPresenceReader = (domains: readonly string[]) => Promise<CompanySeoPresence>;

/**
 * D-360 (5)/D-363/D-494 (D-840) through the directory's own predicate: a verified, unsuspended referrer with a
 * current work email who joined at one of these exact domains means present, paused or full included. Any read
 * failure is "unknown", never "none".
 */
export function createCompanySeoPresence(loadCandidates: CompanyDirectorySource["loadReferrerCandidates"], now: () => number = Date.now): CompanySeoPresenceReader {
  return async domains => {
    const wanted = Array.from(new Set(domains));
    if (wanted.length === 0) return "unknown";
    try {
      const candidates = await loadCandidates(wanted);
      const nowMs = now();
      return candidates.some(candidate => wanted.some(domain => isJoinedReferrer(candidate, domain, nowMs))) ? "present" : "none";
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
 * BUG-8241 (2 Jan 2027): the fill read's bound was 25 from the days when the refresh batch was 25. After
 * SEO-company-capacity raised the batch to 180, a run whose due queue was short asked this read for up to 180 and
 * it threw `limit must be 1..25`, failing the whole hourly job in a second (prod jobRuns 08:06 and 01:04 UTC).
 * The bound covers the batch with the same ceiling as the candidate window, the largest fill a run can ask for.
 */
export const COMPANY_SEO_UNINVENTORIED_LIMIT_MAX = 200;

/**
 * Listed companies' primary domains that have no inventory row yet, so the scheduled refresh reaches a directory
 * company before anyone opens its page. One bounded left join, binary domain order.
 */
export function createMysqlUninventoriedDirectoryDomains(getDatabase: typeof getDb): (limit: number) => Promise<string[]> {
  return async limit => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > COMPANY_SEO_UNINVENTORIED_LIMIT_MAX) throw new RangeError(`limit must be 1..${COMPANY_SEO_UNINVENTORIED_LIMIT_MAX}`);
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
