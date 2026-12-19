// START-catalog-preview (D-754): read-only lookup of a permitted board job in the job catalog.
// The preview route calls this before today's hosted-board answer: a verified companyJobSources row
// by (provider, boardToken) and a catalogJobs row by (sourceId, externalId) through the existing
// unique indexes. No migration, no new index, no full scan.
import { and, asc, desc, eq, isNull } from "drizzle-orm";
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

type CatalogDb = NonNullable<Awaited<ReturnType<typeof getDb>>>;

type VerifiedSource = {
  sourceId: number;
  companyId: number;
  provider: string;
  boardToken: string;
  companyName: string;
  companySlug: string;
  domain: string;
  lastFetchedAt: Date | null;
};

/** A verified board source of a listed company, read by provider + board token through the unique index. */
async function verifiedSource(db: CatalogDb, input: JobLinkCatalogLookupInput): Promise<VerifiedSource | null> {
  const tokenQuery = (token: string) => db.select({
    sourceId: companyJobSources.id,
    companyId: companyJobSources.companyId,
    provider: companyJobSources.provider,
    boardToken: companyJobSources.boardToken,
    companyName: companies.name,
    companySlug: companies.slug,
    domain: companyDomains.domain,
    lastFetchedAt: companyJobSources.lastFetchedAt,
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
  return accepted(source) && source ? source : null;
}

export function createJobLinkCatalogLookup(): JobLinkCatalogLookup {
  return async input => {
    const db = await getDb();
    if (!db) return null;
    const source = await verifiedSource(db, input);
    if (!source) return null;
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

/** SEARCH-board-job-link (D-763): the open catalog row a search answer shows for a permitted board job URL. */
export type JobLinkCatalogJobRow = {
  id: number;
  companyId: number;
  companySlug: string;
  companyName: string;
  title: string;
  locations: string;
  applyUrl: string;
  publishedAt: Date | null;
  level: number;
  closedAt: Date | null;
  workMode: "onsite" | "hybrid" | "remote" | "unknown";
  updatedAt: Date | null;
};

export type JobLinkCatalogJobLookup = (input: JobLinkCatalogLookupInput) => Promise<JobLinkCatalogJobRow | null>;

/**
 * SEARCH-board-job-link (D-763): GET /api/search answers a permitted board job URL from the open
 * catalog row by (provider, boardToken, externalId) through the same verified-source and
 * (sourceId, externalId) indexes the preview route reads. A closed or unknown job is no match.
 */
export function createJobLinkCatalogJobLookup(): JobLinkCatalogJobLookup {
  return async input => {
    const db = await getDb();
    if (!db) return null;
    const source = await verifiedSource(db, input);
    if (!source) return null;
    const row = (await db.select({
      id: catalogJobs.id,
      companyId: catalogJobs.companyId,
      title: catalogJobs.title,
      locations: catalogJobs.locations,
      applyUrl: catalogJobs.applyUrl,
      publishedAt: catalogJobs.publishedAt,
      level: catalogJobs.level,
      closedAt: catalogJobs.closedAt,
      workMode: catalogJobs.workMode,
    })
      .from(catalogJobs)
      .where(and(
        eq(catalogJobs.sourceId, source.sourceId),
        eq(catalogJobs.externalId, input.externalId),
        eq(catalogJobs.companyId, source.companyId),
        isNull(catalogJobs.closedAt),
      ))
      .limit(1))[0];
    if (!row) return null;
    return {
      id: row.id,
      companyId: row.companyId,
      companySlug: source.companySlug,
      companyName: source.companyName,
      title: row.title,
      locations: row.locations,
      applyUrl: row.applyUrl,
      publishedAt: row.publishedAt,
      level: row.level,
      closedAt: row.closedAt,
      workMode: row.workMode,
      updatedAt: source.lastFetchedAt,
    };
  };
}
