import { and, eq } from "drizzle-orm";
import { companies, companyDomains } from "../drizzle/schema";
import type { LedgerTx } from "./creditLedger";

export type CompanyDomainFamily = { primaryDomain: string; domains: readonly string[] };

/** Only an exact domain owned by a listed company expands to that company's domains. */
export async function resolveListedCompanyDomainFamily(source: Pick<LedgerTx, "select">, exactDomain: string): Promise<CompanyDomainFamily> {
  const normalized = exactDomain.trim().toLowerCase();
  const singleton = { primaryDomain: normalized, domains: [normalized] };
  const [owner] = await source.select({ companyId: companyDomains.companyId }).from(companyDomains)
    .innerJoin(companies, eq(companies.id, companyDomains.companyId))
    .where(and(eq(companyDomains.domain, normalized), eq(companies.status, "listed"))).limit(1);
  if (!owner) return singleton;

  const siblings = await source.select({ domain: companyDomains.domain, isPrimary: companyDomains.isPrimary })
    .from(companyDomains).where(eq(companyDomains.companyId, owner.companyId));
  const ordered = siblings.map(row => ({ domain: row.domain.trim().toLowerCase(), isPrimary: row.isPrimary }))
    .filter(row => row.domain.length > 0)
    .sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary) || (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0));
  const domains = Array.from(new Set(ordered.map(row => row.domain)));
  const primaryDomain = domains[0];
  // A non-transactional reader may have seen an ownership change between reads.
  return primaryDomain && domains.includes(normalized) ? { primaryDomain, domains } : singleton;
}
