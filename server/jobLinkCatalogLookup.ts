// START-catalog-preview (D-754): read-only lookup of a permitted board job in the job catalog.
// The preview route calls this before today's hosted-board answer: a verified companyJobSources row
// by (provider, boardToken) and a catalogJobs row by (sourceId, externalId) through the existing
// unique indexes. No migration, no new index, no full scan.
import { and, asc, desc, eq } from "drizzle-orm";
import { catalogJobs, companies, companyDomains, companyJobSources } from "../drizzle/schema";
import type { JobCatalogProvider } from "../shared/jobCatalog";
import { getDb } from "./db";
import { boardTokenMatches } from "./employerRouting";

export type JobLinkCatalogLookupInput = {
  provider: JobCatalogProvider;
  boardToken: string;
  externalId: string;
};

export type JobLinkCatalogMatch = {
  companyDomain: string;
  companyName: string;
  roleTitle: string;
  closed: boolean;
};

export type JobLinkCatalogLookup = (input: JobLinkCatalogLookupInput) => Promise<JobLinkCatalogMatch | null>;

export const JOB_LINK_CATALOG_LOOKUP_TIMEOUT_MS = 1500;

/** Bound the public preview's wait on the catalog read; a slow or failed read falls back to today's answer. */
export async function withJobLinkCatalogLookupTimeout<T>(work: Promise<T | null>, ms = JOB_LINK_CATALOG_LOOKUP_TIMEOUT_MS): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), ms); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createJobLinkCatalogLookup(): JobLinkCatalogLookup {
  return async input => {
    const db = await getDb();
    if (!db) return null;
    const tokenQuery = (token: string) => db.select({
      sourceId: companyJobSources.id,
      companyId: companyJobSources.companyId,
      provider: companyJobSources.provider,
      boardToken: companyJobSources.boardToken,
      companyName: companies.name,
      domain: companyDomains.domain,
    })
      .from(companyJobSources)
      .innerJoin(companies, eq(companies.id, companyJobSources.companyId))
      .innerJoin(companyDomains, eq(companyDomains.companyId, companies.id))
      .where(and(
        eq(companyJobSources.provider, input.provider),
        eq(companyJobSources.boardToken, token),
        eq(companyJobSources.status, "verified"),
        eq(companies.status, "listed"),
      ))
      .orderBy(desc(companyDomains.isPrimary), asc(companyDomains.id))
      .limit(1);
    const accepted = (row: { provider: string; boardToken: string } | undefined) => Boolean(row && row.provider === input.provider && boardTokenMatches(row.boardToken, input.boardToken));
    let source = (await tokenQuery(input.boardToken))[0];
    const lowered = input.boardToken.trim().toLowerCase();
    if (!accepted(source) && lowered !== input.boardToken) source = (await tokenQuery(lowered))[0];
    if (!source || !accepted(source)) return null;
    const row = (await db.select({ title: catalogJobs.title, closedAt: catalogJobs.closedAt })
      .from(catalogJobs)
      .where(and(
        eq(catalogJobs.sourceId, source.sourceId),
        eq(catalogJobs.externalId, input.externalId),
        eq(catalogJobs.companyId, source.companyId),
      ))
      .limit(1))[0];
    if (!row) return null;
    return {
      companyDomain: source.domain.toLowerCase(),
      companyName: source.companyName,
      roleTitle: row.title,
      closed: row.closedAt !== null,
    };
  };
}
