// START-catalog-preview (D-754): read-only lookup of a permitted board job in the job catalog.
// The preview route calls this before today's hosted-board answer: a verified companyJobSources row
// by (provider, boardToken) and a catalogJobs row by (sourceId, externalId) through the existing
// unique indexes. No migration, no new index, no full scan.
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { catalogJobs, companies, companyDomains, companyJobSources } from "../drizzle/schema";
import type { JobCatalogProvider } from "../shared/jobCatalog";
import { canonicalJobApplyUrl, jobApplyUrlCounterpart } from "../shared/jobLinkHosts";
import { getDb } from "./db";
import { boardTokenMatches } from "./employerRouting";

/** Raw spellings read per link: canonical, without and with a trailing slash, each with and without `www.`. */
const APPLY_URL_SPELLINGS = 8;
/** The pasted link and, for an Ashby or Lever job, its posting page or application form (issue #3054). */
export const APPLY_URL_VARIANTS = APPLY_URL_SPELLINGS * 2;

/** Raw apply URL spellings that share one canonical form, so the exact lookup stays an indexed equality read. */
function applyUrlSpellings(canonicalUrl: string): string[] {
  const forms = new Set<string>([canonicalUrl]);
  try {
    const url = new URL(canonicalUrl);
    url.hash = "";
    url.hostname = url.hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
    if (url.pathname.length > 1) url.pathname = url.pathname.replace(/\/+$/, "");
    const bare = url.toString();
    forms.add(bare);
    const withSlash = url.pathname.length > 1 ? `${url.pathname}/` : url.pathname;
    if (withSlash !== url.pathname) {
      const slash = new URL(bare);
      slash.pathname = withSlash;
      forms.add(slash.toString());
    }
    if (!url.hostname.startsWith("www.")) {
      for (const path of [url.pathname, withSlash]) {
        const www = new URL(bare);
        www.hostname = `www.${url.hostname}`;
        www.pathname = path;
        forms.add(www.toString());
      }
    }
  } catch { /* canonicalUrl is already a parsed URL */ }
  return Array.from(forms).slice(0, APPLY_URL_SPELLINGS);
}

/**
 * Every raw spelling of the pasted link and of its Ashby or Lever counterpart. The catalog stores the posting
 * page, while a row synced before issue #3054 holds the application form until the next hourly sync, and a
 * seeker may paste either one. Shared with the search lookup so both answer the same link the same way.
 */
export function applyUrlQueryForms(canonicalUrl: string): string[] {
  const counterpart = jobApplyUrlCounterpart(canonicalUrl);
  const forms = new Set([...applyUrlSpellings(canonicalUrl), ...(counterpart ? applyUrlSpellings(counterpart) : [])]);
  return Array.from(forms).slice(0, APPLY_URL_VARIANTS);
}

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

export const JOB_LINK_CATALOG_LOOKUP_TIMEOUT_MS = 5000;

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

/** SEARCH-own-job-page-link (D-866): a SkipWait job page URL names a catalog job by its catalog id. */
export type JobLinkCatalogJobByIdLookup = (jobId: number) => Promise<JobLinkCatalogJobRow | null>;
export type JobLinkCatalogPreviewByIdLookup = (jobId: number) => Promise<JobLinkCatalogMatch | null>;

type CatalogJobByIdRow = JobLinkCatalogJobRow & { domain: string };

/**
 * SEARCH-own-job-page-link (D-866): the catalog row a SkipWait job page URL names, read by its
 * primary key through the same verified-source and listed-company predicates as the board lookup.
 * Closed rows are returned with `closedAt` set so the caller can answer honestly; an unknown,
 * unverified or hidden-company job is null.
 */
async function catalogJobById(jobId: number): Promise<CatalogJobByIdRow | null> {
  if (!Number.isSafeInteger(jobId) || jobId <= 0) return null;
  const db = await getDb();
  if (!db) return null;
  const row = (await db.select({
    id: catalogJobs.id,
    companyId: catalogJobs.companyId,
    companySlug: companies.slug,
    companyName: companies.name,
    title: catalogJobs.title,
    locations: catalogJobs.locations,
    applyUrl: catalogJobs.applyUrl,
    publishedAt: catalogJobs.publishedAt,
    level: catalogJobs.level,
    closedAt: catalogJobs.closedAt,
    workMode: catalogJobs.workMode,
    updatedAt: companyJobSources.lastFetchedAt,
    domain: companyDomains.domain,
  })
    .from(catalogJobs)
    .innerJoin(companies, eq(companies.id, catalogJobs.companyId))
    .innerJoin(companyJobSources, and(eq(companyJobSources.id, catalogJobs.sourceId), eq(companyJobSources.companyId, catalogJobs.companyId)))
    .innerJoin(companyDomains, eq(companyDomains.companyId, companies.id))
    .where(and(
      eq(catalogJobs.id, jobId),
      eq(companyJobSources.status, "verified"),
      eq(companies.status, "listed"),
    ))
    .orderBy(desc(companyDomains.isPrimary), asc(companyDomains.id))
    .limit(1))[0];
  return row ?? null;
}

/** SEARCH-own-job-page-link (D-866): the search answer's catalog row for a SkipWait job page URL. */
export function createJobLinkCatalogJobByIdLookup(): JobLinkCatalogJobByIdLookup {
  return async jobId => {
    const row = await catalogJobById(jobId);
    if (!row) return null;
    const { domain: _domain, ...job } = row;
    return job;
  };
}

/** SEARCH-own-job-page-link (D-866): the preview answer's employer match for a SkipWait job page URL. */
export function createJobLinkCatalogPreviewByIdLookup(): JobLinkCatalogPreviewByIdLookup {
  return async jobId => {
    const row = await catalogJobById(jobId);
    if (!row) return null;
    return {
      companyDomain: row.domain.toLowerCase(),
      companyName: row.companyName,
      roleTitle: row.title,
      closed: row.closedAt !== null,
    };
  };
}

/** START-workday-catalog-preview (D-1308): the preview's employer match for a forbidden-host link that matches an open catalog row by canonical apply URL. */
export type JobLinkCatalogPreviewByUrlLookup = (canonicalUrl: string) => Promise<JobLinkCatalogMatch | null>;

/**
 * START-workday-catalog-preview (D-1308): the preview route's read-only lookup for a Workday-hosted link
 * by canonical apply URL, through the same predicates and apply-URL spellings as `findCatalogJobByApplyUrl`
 * in search.ts (open row, verified source, listed company, posting/form counterpart, primary domain).
 * No migration, index or outbound request; a closed or unknown link is null.
 */
export function createJobLinkCatalogPreviewByUrlLookup(): JobLinkCatalogPreviewByUrlLookup {
  return async canonicalUrl => {
    const db = await getDb();
    if (!db) return null;
    const canonical = canonicalJobApplyUrl(canonicalUrl);
    if (!canonical) return null;
    const forms = applyUrlQueryForms(canonical);
    const rows = await db.select({
      companyId: catalogJobs.companyId,
      companyName: companies.name,
      title: catalogJobs.title,
      applyUrl: catalogJobs.applyUrl,
      closedAt: catalogJobs.closedAt,
    })
      .from(catalogJobs)
      .innerJoin(companies, eq(companies.id, catalogJobs.companyId))
      .innerJoin(companyJobSources, and(eq(companyJobSources.id, catalogJobs.sourceId), eq(companyJobSources.companyId, catalogJobs.companyId)))
      .where(and(
        isNull(catalogJobs.closedAt),
        eq(companyJobSources.status, "verified"),
        eq(companies.status, "listed"),
        inArray(catalogJobs.applyUrl, forms),
      ))
      .orderBy(desc(catalogJobs.publishedAt), desc(catalogJobs.id))
      .limit(APPLY_URL_VARIANTS);
    const counterpart = jobApplyUrlCounterpart(canonical);
    // The row holding the exact pasted link wins; the same job's other page (posting or form) answers otherwise.
    const row = rows.find(item => canonicalJobApplyUrl(item.applyUrl) === canonical)
      ?? (counterpart ? rows.find(item => canonicalJobApplyUrl(item.applyUrl) === counterpart) : undefined);
    if (!row) return null;
    const domain = (await db.select({ domain: companyDomains.domain })
      .from(companyDomains)
      .where(eq(companyDomains.companyId, row.companyId))
      .orderBy(desc(companyDomains.isPrimary), asc(companyDomains.id))
      .limit(1))[0];
    if (!domain) return null;
    return {
      companyDomain: domain.domain.toLowerCase(),
      companyName: row.companyName,
      roleTitle: row.title,
      closed: row.closedAt !== null,
    };
  };
}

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
