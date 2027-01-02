// SEARCH-universal (D-394): the one search answer. One box takes a job title,
// a job link, a company name or a company website and answers with careers job
// links (each job's applyUrl, the original posting), referrer presence and
// "Ask for a referral". Classification and ranking are pure; the route
// (server/searchRoutes.ts) owns HTTP and the default wiring reads the same
// directory, discovery, preview and catalog sources the existing surfaces use.
//
// No new data source and no paid API: the directory (companies +
// companyDomains), worldwide discovery (Wikidata), the existing job-link
// preview and the catalog jobs table. Presence is the one referrer fact a
// public answer may carry (D-360 (5), D-363) and is never availability (D-176).
import { and, desc, eq, inArray, isNull, like, or, sql, type SQL } from "drizzle-orm";
import { getDomainWithoutSuffix } from "tldts";
import type { AdminCompany, DiscoveredCompany } from "../shared/companies";
import { COMPANY_NAME_ALIASES } from "../shared/companyNameAliases";
import { JOB_CATALOG_ENABLED, type JobLevel } from "../shared/jobCatalog";
import { foldLocation } from "../shared/jobLocation";
import { buildJobTitleTermGroups, buildJobTitleTermPlans, buildPhraseCollapsedGroups, classifyTextSearchKind, isTechnicalSkillTerm, jobTitleTermPattern, MAX_JOB_TITLE_GROUPS, normalizeTitleText, queryHasJobTitleWords, queryHasTechnicalSkill, rankJobTitleWithSynonyms, stripRoleAtConnector, stripTechnicalSkillTerms, technicalSkillSqlReplacements, tokenizeJobTitleWords, type JobTitleTermGroup } from "../shared/jobTitleTerms";
import { buildTitleFulltext } from "./jobTitleFulltext";
import { companyFirstRemoteQuery, isBareJobSearchQuery, isBareRemotePhrase, isBareWorkModePhrase, isRemoteJobsQuery, inPlaceRemoteQuery, leadingPlaceCandidate, placeFirstRemoteQuery, placeFirstWorkModeQuery, placeOnlyJobQuery, remoteInPlace, roleRemotePlaceQuery, splitCareerStageQuery, splitEmploymentTypeQuery, splitLeadingRemote, splitWorkModePhrase, stripJobSearchWord, type JobsResultsEmploymentType } from "../shared/jobsResults";
import { barePlaceQuery, companyNameSplitCandidate, isKnownPlaceName, isPlaceAliasOnly, splitLeadingLocation, splitTrailingLocation } from "./locationSearch";
import { SEARCH_COMPANY_LIMIT, SEARCH_JOB_LIMIT, SEARCH_MAX_OFFSET, searchJobLinkSchema, searchNextOffset, searchResponseSchema, type SearchCompanyHit, type SearchInputKind, type SearchJobHit, type SearchJobLink, type SearchResponse } from "../shared/search";
import { completeTargetRoleUrl, isValidTargetRoleUrl } from "../shared/referralUrl";
import { canonicalJobApplyUrl, isForbiddenJobLinkHost, jobApplyUrlCounterpart, permittedJobBoardFromUrl } from "../shared/jobLinkHosts";
import { ownJobPageId } from "../shared/jobPath";
import type { NormalizedCatalogJob } from "./jobSources/greenhouse";
import { parseCareerPage } from "./jobSources/careerPage";
import { careerIo, permittedCareerRead } from "./jobSources/careerRead";
import { catalogJobs, companies as companiesTable, companyJobSources } from "../drizzle/schema";
import { COMPANY_DISCOVERY_ENABLED, COMPANY_DISCOVERY_LIMIT, COMPANY_DISCOVERY_MIN_QUERY, discoverCompanies, type DiscoveryOutcome } from "./companyDiscovery";
import { assembleCompanies, computePresentCompanyIds } from "./companyDirectory";
import { resolveCompanySource, type CompanyDirectorySource, type CompanyDomainRecord } from "./companyDirectorySource";
import { createDirectoryListCache, directoryListMaxAgeMs } from "./companyDirectoryListCache";
import { registerDirectorySnapshotInvalidator } from "./directorySnapshotInvalidation";
import { correctedMixedCompanyQuery, correctedRoleQuery, inCompanyAtQuery, mixedQueryWords, namesDiscoveredCompany, normalizeCompanyName, searchCompanies, searchCompaniesForgiving, stripCompanySearchWord, aliasResolution } from "./companySearch";
import { workDomainFor } from "./companyWorkDomain";
import { directEmployerDomainFromTargetUrl, forbiddenHostEmployerCandidatesFromTargetUrl, normalizedEmployerKey, verifiedEmployerDomainFromProtectedHostedListing } from "./employerRouting";
import { getDb, likeSearchPattern } from "./db";
import { previewJobLink, type JobLinkPreview } from "./jobLinkPreview";
import { APPLY_URL_VARIANTS, applyUrlQueryForms, createJobLinkCatalogJobByIdLookup, createJobLinkCatalogJobLookup, type JobLinkCatalogJobRow, type JobLinkCatalogLookupInput } from "./jobLinkCatalogLookup";
import { loadJobPlaceResolver } from "./jobPlaces";
import { jobPlaceFilter } from "./jobPlaceFilter";
import { interleaveEmployers } from "./jobExplorerStore";
import { captureServerError } from "./sentry";
import { catalogLocationsSchema, createCatalogRowValidator, isTransientCatalogError, readCatalogWithRetry, reportSearchFailure, SearchRecoveryError, type CatalogJobCandidateRow } from "./searchRecovery";

/** What the input is, before any data is read. */
export type SearchInputShape = "job-link" | "company-website" | "text";

/**
 * A bare host (or a host with only a trailing slash) is a company website;
 * any http(s) link with a path is a posting candidate the preview resolves.
 * Plain words are text: the answer decides between a company name and a job
 * title. Anything that cannot become an http(s) link is text, never a URL.
 */
export function classifySearchInput(raw: string): SearchInputShape {
  const value = raw.trim();
  if (!value) return "text";
  const completed = completeTargetRoleUrl(value);
  if (!isValidTargetRoleUrl(completed)) return "text";
  try {
    const url = new URL(completed);
    return url.pathname.replace(/\/+$/, "") ? "job-link" : "company-website";
  } catch {
    return "text";
  }
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");

/** A host from any accepted link form, lowercase and without `www.` or a trailing dot. */
export function hostOf(value: string): string | null {
  try {
    return new URL(completeTargetRoleUrl(value.trim())).hostname.toLowerCase().replace(/^www\./, "").replace(/\.$/, "");
  } catch {
    return null;
  }
}

/**
 * 0 title equals the phrase, 1 title starts with it, 2 title contains it,
 * 3 all words/synonyms match in order (hyphen/space folded), 4 all words/synonyms
 * match anywhere, 5 a location contains it, undefined for no match (D-500).
 * With `companyName`, a term the title does not say may be a whole word of that name ("stripe frontend engineer").
 */
export function rankJobTitle(title: string, locations: readonly string[], query: string, companyName?: string): number | undefined {
  return rankJobTitleWithSynonyms(title, locations, query, companyName);
}

/** The rank of a job at a company the search names: its own jobs come before any other match. */
const OWN_COMPANY_RANK = -1;

/** One catalog row as the search reads it; `closedAt` is how "open only" is enforced. */
export type CatalogJobRow = {
  id: number;
  companyId: number;
  companySlug: string;
  companyName: string;
  title: string;
  locations: string[];
  applyUrl: string;
  publishedAt: string | null;
  level: number;
  closedAt: string | null;
  workMode?: string;
  locationMatch?: boolean;
  /** D-755/D-452 (8): the newest source fetch time behind the read; never shown per job. */
  updatedAt?: string | null;
};

/** D-755/D-452 (8): the newest source fetch time across the rows read, or undefined when none has one. */
function latestUpdatedAt(rows: readonly CatalogJobRow[]): string | undefined {
  let latest: string | undefined;
  for (const row of rows) {
    if (!row.updatedAt) continue;
    if (latest === undefined || Date.parse(row.updatedAt) > Date.parse(latest)) latest = row.updatedAt;
  }
  return latest;
}

/** D-755/D-452 (8): a raw SQL MAX(timestamp) value as an ISO datetime, or undefined when absent/unreadable. */
function catalogUpdatedAt(value: unknown): string | undefined {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : undefined;
  if (typeof value !== "string" || !value) return undefined;
  const parsed = Date.parse(value.includes("T") ? value : `${value.replace(" ", "T")}Z`);
  return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
}

function publishedTime(row: CatalogJobRow): number {
  const time = row.publishedAt ? Date.parse(row.publishedAt) : NaN;
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/** Open jobs only, ranked by rankJobTitle, newest first inside a rank, id descending as the stable tiebreak. */
export function searchCatalogJobs(rows: readonly CatalogJobRow[], query: string, limit: number, ownCompanyIds?: ReadonlySet<number>): CatalogJobRow[] {
  // `ownCompanyIds` are the companies the search names: every open job of theirs matches and comes first.
  const hits = rows
    .filter(row => row.closedAt === null)
    .map(row => ({ row, rank: ownCompanyIds?.has(row.companyId) ? OWN_COMPANY_RANK : rankJobTitle(row.title, row.locations, query, row.companyName) }))
    .filter((hit): hit is { row: CatalogJobRow; rank: number } => hit.rank !== undefined)
    .sort((a, b) => a.rank - b.rank || publishedTime(b.row) - publishedTime(a.row) || b.row.id - a.row.id);
  // SEARCH-employer-diversity (D-1270): spread the ranked list across employers so one employer cannot fill
  // the page; a named company's own jobs stay first as their own block.
  const own = hits.filter(hit => hit.rank === OWN_COMPANY_RANK).map(hit => hit.row);
  const rest = hits.filter(hit => hit.rank !== OWN_COMPANY_RANK).map(hit => hit.row);
  return [...interleaveEmployers(own), ...interleaveEmployers(rest)].slice(0, Math.max(0, limit));
}

/**
 * D-441: with a location, jobs there come first (ranked as usual), then jobs elsewhere fill the answer,
 * so a seeker sees "none in your location" and the other locations instead of an empty list.
 */
export async function rankedSearchJobs(deps: Pick<UniversalSearchDeps, "searchJobs">, query: string, location?: string, ownCompanyIds: readonly number[] = [], validator = createCatalogRowValidator(), workMode?: "remote" | "hybrid" | "onsite" | "place", employmentType?: JobsResultsEmploymentType, level?: JobLevel): Promise<CatalogJobRow[]> {
  // D-812: a bare employment-type phrase has no title predicate; the SQL read is newest first with the
  // employmentType filter, and jobs in `location` come first when a place was given.
  if (employmentType && workMode === undefined) {
    const read = async (place?: string) => validator.validate(await readCatalogWithRetry(() => {
      if (level !== undefined) return place === undefined
        ? deps.searchJobs("", SEARCH_JOB_LIMIT * 5, undefined, ownCompanyIds, undefined, employmentType, level)
        : deps.searchJobs("", SEARCH_JOB_LIMIT * 5, place, ownCompanyIds, undefined, employmentType, level);
      return place === undefined
        ? deps.searchJobs("", SEARCH_JOB_LIMIT * 5, undefined, ownCompanyIds, undefined, employmentType)
        : deps.searchJobs("", SEARCH_JOB_LIMIT * 5, place, ownCompanyIds, undefined, employmentType);
    }));
    if (!location) {
      const rows = await read();
      validator.assertAvailable();
      return rows.slice(0, SEARCH_JOB_LIMIT);
    }
    let matches: ReturnType<Awaited<ReturnType<typeof loadJobPlaceResolver>>["matcher"]>;
    try {
      matches = (await loadJobPlaceResolver()).matcher(location);
    } catch {
      throw new SearchRecoveryError("location_resolver");
    }
    const local = await read(location);
    const all = await read();
    validator.assertAvailable();
    const localIds = new Set(local.map(row => row.id));
    const elsewhere = all.filter(row => !localIds.has(row.id));
    return [...local.map(row => ({ ...row, locationMatch: true })), ...elsewhere.map(row => ({ ...row, locationMatch: false }))].slice(0, SEARCH_JOB_LIMIT);
  }
  // D-777/D-795/D-811: a work-mode or place-only read has no title predicate; the SQL read is newest first.
  // A place-only, Hybrid or On-site read keeps the location filter; a Remote one ignores it.
  if (workMode === "remote" || workMode === "hybrid" || workMode === "onsite" || workMode === "place") {
    const remoteRows = validator.validate(await readCatalogWithRetry(() => level === undefined
      ? deps.searchJobs(query, SEARCH_JOB_LIMIT * 5, location, ownCompanyIds, workMode)
      : deps.searchJobs(query, SEARCH_JOB_LIMIT * 5, location, ownCompanyIds, workMode, undefined, level)));
    validator.assertAvailable();
    return remoteRows.slice(0, SEARCH_JOB_LIMIT).map(row => ({ ...row, locationMatch: true }));
  }
  // SEARCH-bare-career-stage-query (D-1018): a bare career-stage phrase has no title predicate; the SQL
  // read is newest first with the level filter, and jobs in `location` come first when a place was given.
  if (level !== undefined && !query.trim()) {
    const read = async (place?: string) => validator.validate(await readCatalogWithRetry(() =>
      place === undefined
        ? deps.searchJobs("", SEARCH_JOB_LIMIT * 5, undefined, ownCompanyIds, undefined, undefined, level)
        : deps.searchJobs("", SEARCH_JOB_LIMIT * 5, place, ownCompanyIds, undefined, undefined, level)));
    if (!location) {
      const rows = await read();
      validator.assertAvailable();
      return rows.slice(0, SEARCH_JOB_LIMIT);
    }
    let matches: ReturnType<Awaited<ReturnType<typeof loadJobPlaceResolver>>["matcher"]>;
    try {
      matches = (await loadJobPlaceResolver()).matcher(location);
    } catch {
      throw new SearchRecoveryError("location_resolver");
    }
    const local = await read(location);
    const all = await read();
    validator.assertAvailable();
    const localIds = new Set(local.map(row => row.id));
    const elsewhere = all.filter(row => !localIds.has(row.id));
    return [...local.map(row => ({ ...row, locationMatch: true })), ...elsewhere.map(row => ({ ...row, locationMatch: false }))].slice(0, SEARCH_JOB_LIMIT);
  }
  // The extra arguments travel only when the search names a company or filters a level, so every other read is exactly as before.
  const own = ownCompanyIds.length > 0 ? new Set(ownCompanyIds) : undefined;
  const read = async (place?: string) => validator.validate(await readCatalogWithRetry(() => {
    if (level !== undefined) return deps.searchJobs(query, SEARCH_JOB_LIMIT * 5, place, ownCompanyIds, undefined, undefined, level);
    if (own) return deps.searchJobs(query, SEARCH_JOB_LIMIT * 5, place, ownCompanyIds);
    return place === undefined ? deps.searchJobs(query, SEARCH_JOB_LIMIT * 5) : deps.searchJobs(query, SEARCH_JOB_LIMIT * 5, place);
  }));
  const candidates = await read();
  if (!location) {
    validator.assertAvailable();
    return searchCatalogJobs(candidates, query, SEARCH_JOB_LIMIT, own);
  }
  let matches: ReturnType<Awaited<ReturnType<typeof loadJobPlaceResolver>>["matcher"]>;
  try {
    matches = (await loadJobPlaceResolver()).matcher(location);
  } catch {
    throw new SearchRecoveryError("location_resolver");
  }
  const localCandidates = await read(location);
  validator.assertAvailable();
  const local = searchCatalogJobs(localCandidates.filter(row => matches(row.locations, row.workMode)), query, SEARCH_JOB_LIMIT, own);
  const elsewhere = searchCatalogJobs(candidates.filter(row => !matches(row.locations, row.workMode)), query, SEARCH_JOB_LIMIT - local.length, own);
  return [...local.map(row => ({ ...row, locationMatch: true })), ...elsewhere.map(row => ({ ...row, locationMatch: false }))];
}

export type RankedSearchPage = { jobs: CatalogJobRow[]; total: number; localTotal?: number; updatedAt?: string };

/**
 * SEARCH-api-paging: one page of the ranked search at `offset` and the full count of matching open jobs.
 * The page read is bounded to the page (the SQL read is LIMIT/OFFSET in the same ranked order); the count
 * is one COUNT(*) over the same eligible snapshot. A caller without a page reader falls back to the
 * bounded candidate read, sliced to the page.
 */
export async function rankedSearchPage(
  deps: Pick<UniversalSearchDeps, "searchJobs" | "searchJobsPage">,
  query: string,
  offset: number,
  location?: string,
  ownCompanyIds: readonly number[] = [],
  validator = createCatalogRowValidator(),
  workMode?: "remote" | "hybrid" | "onsite" | "place",
  employmentType?: JobsResultsEmploymentType,
  level?: JobLevel,
): Promise<RankedSearchPage> {
  // D-812: a bare employment-type phrase pages the employmentType filter with no title predicate; the
  // SQL read ranks jobs in `location` first when a place was given.
  if (employmentType && workMode === undefined) {
    const readPage = deps.searchJobsPage;
    const page: { jobs: CatalogJobCandidateRow[]; total: number; localTotal?: number; updatedAt?: string } = readPage
      ? await readCatalogWithRetry(() => level === undefined
        ? readPage("", SEARCH_JOB_LIMIT, offset, location, ownCompanyIds, undefined, employmentType)
        : readPage("", SEARCH_JOB_LIMIT, offset, location, ownCompanyIds, undefined, employmentType, level))
      : await (async () => {
        const rows = await readCatalogWithRetry(() => level === undefined
          ? deps.searchJobs("", offset + SEARCH_JOB_LIMIT, location, ownCompanyIds, undefined, employmentType)
          : deps.searchJobs("", offset + SEARCH_JOB_LIMIT, location, ownCompanyIds, undefined, employmentType, level));
        const slice = rows.slice(offset, offset + SEARCH_JOB_LIMIT);
        return { jobs: slice, total: Math.max(rows.length, offset + slice.length) };
      })();
    const rows = validator.validate(page.jobs);
    validator.assertAvailable();
    const updatedAt = page.updatedAt ?? latestUpdatedAt(rows);
    if (!location) return { jobs: rows, total: page.total, ...(updatedAt ? { updatedAt } : {}) };
    let matches: ReturnType<Awaited<ReturnType<typeof loadJobPlaceResolver>>["matcher"]>;
    try {
      matches = (await loadJobPlaceResolver()).matcher(location);
    } catch {
      throw new SearchRecoveryError("location_resolver");
    }
    const local = rows.filter(row => matches(row.locations, row.workMode));
    const elsewhere = rows.filter(row => !matches(row.locations, row.workMode));
    return {
      jobs: [...local.map(row => ({ ...row, locationMatch: true })), ...elsewhere.map(row => ({ ...row, locationMatch: false }))],
      total: page.total,
      ...(page.localTotal !== undefined ? { localTotal: page.localTotal } : {}),
      ...(updatedAt ? { updatedAt } : {}),
    };
  }
  // D-777/D-795/D-811: a work-mode or place-only page has no title predicate and no place ranking; the read is newest first.
  if (workMode === "remote" || workMode === "hybrid" || workMode === "onsite" || workMode === "place") {
    const readPage = deps.searchJobsPage;
    const page: { jobs: CatalogJobCandidateRow[]; total: number; updatedAt?: string } = readPage
      ? await readCatalogWithRetry(() => level === undefined
        ? readPage(query, SEARCH_JOB_LIMIT, offset, location, ownCompanyIds, workMode)
        : readPage(query, SEARCH_JOB_LIMIT, offset, location, ownCompanyIds, workMode, undefined, level))
      : await (async () => {
        const rows = await readCatalogWithRetry(() => level === undefined
          ? deps.searchJobs(query, offset + SEARCH_JOB_LIMIT, location, ownCompanyIds, workMode)
          : deps.searchJobs(query, offset + SEARCH_JOB_LIMIT, location, ownCompanyIds, workMode, undefined, level));
        const slice = rows.slice(offset, offset + SEARCH_JOB_LIMIT);
        return { jobs: slice, total: Math.max(rows.length, offset + slice.length) };
      })();
    const rows = validator.validate(page.jobs);
    validator.assertAvailable();
    const updatedAt = page.updatedAt ?? latestUpdatedAt(rows);
    return {
      jobs: rows.map(row => ({ ...row, locationMatch: true })),
      total: page.total,
      ...(updatedAt ? { updatedAt } : {}),
    };
  }
  // SEARCH-bare-career-stage-query (D-1018): a bare career-stage phrase pages the level filter with no
  // title predicate; the SQL read ranks jobs in `location` first when a place was given.
  if (level !== undefined && !query.trim()) {
    const readPage = deps.searchJobsPage;
    const page: { jobs: CatalogJobCandidateRow[]; total: number; localTotal?: number; updatedAt?: string } = readPage
      ? await readCatalogWithRetry(() => readPage("", SEARCH_JOB_LIMIT, offset, location, ownCompanyIds, undefined, undefined, level))
      : await (async () => {
        const rows = await readCatalogWithRetry(() => deps.searchJobs("", offset + SEARCH_JOB_LIMIT, location, ownCompanyIds, undefined, undefined, level));
        const slice = rows.slice(offset, offset + SEARCH_JOB_LIMIT);
        return { jobs: slice, total: Math.max(rows.length, offset + slice.length) };
      })();
    const rows = validator.validate(page.jobs);
    validator.assertAvailable();
    const updatedAt = page.updatedAt ?? latestUpdatedAt(rows);
    if (!location) return { jobs: rows, total: page.total, ...(updatedAt ? { updatedAt } : {}) };
    let matches: ReturnType<Awaited<ReturnType<typeof loadJobPlaceResolver>>["matcher"]>;
    try {
      matches = (await loadJobPlaceResolver()).matcher(location);
    } catch {
      throw new SearchRecoveryError("location_resolver");
    }
    const local = rows.filter(row => matches(row.locations, row.workMode));
    const elsewhere = rows.filter(row => !matches(row.locations, row.workMode));
    return {
      jobs: [...local.map(row => ({ ...row, locationMatch: true })), ...elsewhere.map(row => ({ ...row, locationMatch: false }))],
      total: page.total,
      ...(page.localTotal !== undefined ? { localTotal: page.localTotal } : {}),
      ...(updatedAt ? { updatedAt } : {}),
    };
  }
  const readPage = deps.searchJobsPage;
  const page: { jobs: CatalogJobCandidateRow[]; total: number; localTotal?: number; updatedAt?: string } = readPage
    ? await readCatalogWithRetry(() => level === undefined
      ? readPage(query, SEARCH_JOB_LIMIT, offset, location, ownCompanyIds)
      : readPage(query, SEARCH_JOB_LIMIT, offset, location, ownCompanyIds, undefined, undefined, level))
    : await (async () => {
      const rows = await readCatalogWithRetry(() => level === undefined
        ? deps.searchJobs(query, offset + SEARCH_JOB_LIMIT, location, ownCompanyIds)
        : deps.searchJobs(query, offset + SEARCH_JOB_LIMIT, location, ownCompanyIds, undefined, undefined, level));
      const slice = rows.slice(offset, offset + SEARCH_JOB_LIMIT);
      return { jobs: slice, total: Math.max(rows.length, offset + slice.length) };
    })();
  const rows = validator.validate(page.jobs);
  validator.assertAvailable();
  const updatedAt = page.updatedAt ?? latestUpdatedAt(rows);
  // SEARCH-employer-diversity (D-1270): the page read is LIMIT/OFFSET over one ranked, employer-spread total
  // order (place first, then a named company's own jobs, then the employer round-robin), so the page is
  // returned in that order. Re-ranking the slice here would reorder a page that starts mid-round and break
  // "every matching job once across pages"; offset=0 is the same first page the plain answer returns.
  if (!location) {
    return { jobs: rows, total: page.total, ...(updatedAt ? { updatedAt } : {}) };
  }
  let matches: ReturnType<Awaited<ReturnType<typeof loadJobPlaceResolver>>["matcher"]>;
  try {
    matches = (await loadJobPlaceResolver()).matcher(location);
  } catch {
    throw new SearchRecoveryError("location_resolver");
  }
  const local = rows.filter(row => matches(row.locations, row.workMode));
  const elsewhere = rows.filter(row => !matches(row.locations, row.workMode));
  return {
    jobs: [...local.map(row => ({ ...row, locationMatch: true })), ...elsewhere.map(row => ({ ...row, locationMatch: false }))],
    total: page.total,
    ...(page.localTotal !== undefined ? { localTotal: page.localTotal } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

/** The directory rows and the presence ids one search answer needs, read once. */
export type DirectorySnapshot = {
  companies: readonly AdminCompany[];
  presentIds: ReadonlySet<number>;
};

/** One job page read for a pasted link: its JobPosting, company evidence and canonical apply URL. */
export type JobPostingRead = {
  job: NormalizedCatalogJob;
  companyName?: string;
  companyDomain?: string;
  canonicalUrl: string;
};

export type UniversalSearchDeps = {
  loadDirectory: () => Promise<DirectorySnapshot>;
  discover: (query: string, clientKey?: string) => Promise<DiscoveryOutcome>;
  preview: (url: string) => Promise<JobLinkPreview>;
  /**
   * Candidate rows for a text query (bounded), only rows naming `location` when given (D-441); ranking happens here.
   * `ownCompanyIds` (D-500 follow-up) are the companies the search names: their open jobs are candidates too, and come first.
   */
  searchJobs: (query: string, candidateLimit: number, location?: string, ownCompanyIds?: readonly number[], workMode?: "remote" | "hybrid" | "onsite" | "place", employmentType?: JobsResultsEmploymentType, level?: JobLevel) => Promise<CatalogJobCandidateRow[]>;
  /**
   * SEARCH-api-paging: one bounded page of the ranked search at `offset` and the full count of matching open
   * jobs (with the place-first count when a location was given). Absent, an offset page falls back to the
   * bounded candidate read sliced to the page. D-777 adds the optional Remote work-mode read (newest first,
   * no title predicate).
   */
  searchJobsPage?: (query: string, limit: number, offset: number, location?: string, ownCompanyIds?: readonly number[], workMode?: "remote" | "hybrid" | "onsite" | "place", employmentType?: JobsResultsEmploymentType, level?: JobLevel) => Promise<{ jobs: CatalogJobCandidateRow[]; total: number; localTotal?: number; updatedAt?: string }>;
  catalogEnabled: () => boolean;
  /** JOBS-url-any: exact open catalog job on its canonical apply URL, when one exists. */
  findCatalogJobByUrl?: (canonicalUrl: string) => Promise<CatalogJobRow | undefined>;
  /**
   * SEARCH-board-job-link (D-763): the open catalog row for a permitted board job URL by
   * (provider, boardToken, externalId) — the lookup the preview route uses. Absent, the exact
   * applyUrl match and the posting read decide as before.
   */
  findCatalogJobByBoard?: (input: JobLinkCatalogLookupInput) => Promise<CatalogJobCandidateRow | null>;
  /**
   * SEARCH-own-job-page-link (D-866): the catalog row a SkipWait job page URL names, by its catalog
   * id (open or closed). Absent, the URL falls through to the posting read as before.
   */
  findCatalogJobById?: (jobId: number) => Promise<JobLinkCatalogJobRow | null>;
  /** JOBS-url-any: read the single JobPosting on a permitted board's job URL or a company's own page. */
  readJobPosting?: (canonicalUrl: string) => Promise<JobPostingRead | undefined>;
  /** JOBS-url-any: queue a permitted board for jobs-index admission (best effort; never fails the answer). */
  queueJobBoard?: (boardUrl: string) => Promise<unknown>;
};

const domainMatches = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`) || domain.endsWith(`.${host}`);

/** The directory company that owns a host, subdomain-aware in both directions and after the work-domain rules. */
function companyForHost(snapshot: DirectorySnapshot, host: string): AdminCompany | undefined {
  const candidates = [host, workDomainFor(host)];
  return snapshot.companies.find(company => company.domains.some(domain => candidates.some(candidate => domainMatches(candidate, domain))));
}

function companyForDomain(snapshot: DirectorySnapshot, domain: string): AdminCompany | undefined {
  const host = domain.trim().toLowerCase().replace(/^www\./, "");
  if (!host) return undefined;
  return snapshot.companies.find(company => company.domains.some(own => domainMatches(host, own)));
}

function companyHit(company: AdminCompany, presentIds: ReadonlySet<number>): SearchCompanyHit {
  return {
    slug: company.slug,
    name: company.name,
    initials: company.initials,
    industry: company.industry,
    location: company.location,
    functions: company.functions,
    blurb: company.blurb,
    domains: company.domains,
    referrerPresence: presentIds.has(company.id) ? "present" : "none",
  };
}

function jobHit(row: CatalogJobRow, presentIds: ReadonlySet<number>, locationDetails: boolean): SearchJobHit {
  return {
    id: row.id,
    companySlug: row.companySlug,
    companyName: row.companyName,
    title: row.title,
    locations: row.locations,
    applyUrl: row.applyUrl,
    publishedAt: row.publishedAt,
    level: row.level,
    referrerPresence: presentIds.has(row.companyId) ? "present" : "none",
    ...(locationDetails && row.locationMatch !== undefined ? { locationMatch: row.locationMatch } : {}),
  };
}

function jobLinkOf(preview: JobLinkPreview, snapshot: DirectorySnapshot): SearchJobLink {
  const owner = preview.companyDomain ? companyForDomain(snapshot, preview.companyDomain) : undefined;
  return {
    url: preview.canonicalUrl,
    companySlug: owner?.slug ?? null,
    companyName: owner?.name ?? preview.companyName?.trim() ?? null,
    roleTitle: preview.roleTitle?.trim() || null,
    employerConfidence: preview.employerConfidence,
    status: preview.status,
  };
}

/** Only one directory company may answer a handle or name; any other match stays unresolved (JOBS-url-any). */
function companyForToken(snapshot: DirectorySnapshot, raw: string | undefined): AdminCompany | undefined {
  const token = normalizedEmployerKey(raw ?? "");
  if (!token) return undefined;
  const matches = snapshot.companies.filter(company => {
    if (normalizedEmployerKey(company.slug) === token || normalizedEmployerKey(company.name) === token) return true;
    if ((COMPANY_NAME_ALIASES[company.slug] ?? []).some(alias => normalizedEmployerKey(alias) === token)) return true;
    return company.domains.some(domain => {
      const label = domain.trim().toLowerCase().replace(/^www\./, "").split(".")[0] ?? "";
      return normalizedEmployerKey(label) === token;
    });
  });
  return matches.length === 1 ? matches[0] : undefined;
}

function companyForName(snapshot: DirectorySnapshot, name: string | undefined): AdminCompany | undefined {
  const key = normalizedEmployerKey(name ?? "");
  if (!key) return undefined;
  const matches = snapshot.companies.filter(company => normalizedEmployerKey(company.name) === key
    || normalizedEmployerKey(company.slug) === key
    || (COMPANY_NAME_ALIASES[company.slug] ?? []).some(alias => normalizedEmployerKey(alias) === key));
  return matches.length === 1 ? matches[0] : undefined;
}

/** A forbidden host is never asked for its company: only exact reviewed evidence or one unambiguous link-text handle. */
function companyForForbiddenHostLink(url: string, snapshot: DirectorySnapshot): AdminCompany | undefined {
  const reviewed = verifiedEmployerDomainFromProtectedHostedListing(url);
  const fromReviewed = reviewed ? companyForDomain(snapshot, reviewed) : undefined;
  if (fromReviewed) return fromReviewed;
  const candidates = forbiddenHostEmployerCandidatesFromTargetUrl(url);
  return candidates.length === 1 ? companyForToken(snapshot, candidates[0]) : undefined;
}

function companyForPosting(posting: JobPostingRead, snapshot: DirectorySnapshot, boardToken?: string): AdminCompany | undefined {
  const fromDomain = posting.companyDomain ? companyForDomain(snapshot, posting.companyDomain) : undefined;
  if (fromDomain) return fromDomain;
  const fromName = companyForName(snapshot, posting.companyName);
  if (fromName) return fromName;
  return boardToken ? companyForToken(snapshot, boardToken) : undefined;
}

function searchJobLinkFromPosting(posting: JobPostingRead, owner: AdminCompany | undefined, confidence: SearchJobLink["employerConfidence"]): SearchJobLink | null {
  try {
    const url = canonicalJobApplyUrl(posting.job.applyUrl) ?? posting.canonicalUrl;
    const companyName = owner?.name ?? posting.companyName?.trim() ?? null;
    return searchJobLinkSchema.parse({
      url,
      companySlug: owner?.slug ?? null,
      companyName: companyName || null,
      roleTitle: posting.job.title.trim() || null,
      employerConfidence: confidence,
      status: "fresh",
    });
  } catch {
    return null;
  }
}

/** Discovery candidates the directory does not hold, deduped by domain (the existing route's rule). */
function discoveredOnly(snapshot: DirectorySnapshot, outcome: DiscoveryOutcome): DiscoveredCompany[] {
  const held = snapshot.companies.flatMap(company => company.domains);
  return outcome.companies
    .filter(candidate => !held.some(domain => domainMatches(candidate.domain, domain)))
    .slice(0, COMPANY_DISCOVERY_LIMIT);
}

async function discoverSafely(deps: UniversalSearchDeps, query: string, clientKey?: string): Promise<{ discovered: DiscoveredCompany[]; state: "ok" | "degraded" }> {
  if (!COMPANY_DISCOVERY_ENABLED || normalize(query).length < COMPANY_DISCOVERY_MIN_QUERY) return { discovered: [], state: "ok" };
  try {
    const outcome = await deps.discover(query, clientKey);
    return { discovered: outcome.companies, state: outcome.degraded ? "degraded" : "ok" };
  } catch {
    return { discovered: [], state: "degraded" };
  }
}

/** The search is this company's name: its name, or one of its listed other names, after the usual folding. */
function isExactCompanyName(text: string, name: string, aliases: readonly string[] = []): boolean {
  const q = normalizeCompanyName(text);
  return q.length > 0 && [name, ...aliases].some(candidate => normalizeCompanyName(candidate) === q);
}

/** The fewest characters at which a lone company whose name starts with the search is taken as the one meant. */
const OWN_COMPANY_PREFIX_MIN = 3;

/**
 * D-500 follow-up: the directory companies a search names, whose own open jobs lead the answer. Before this, a
 * company search listed only the jobs whose TITLE says the company's name: "coinbase" answered with 1 of its 255
 * jobs under the heading "Jobs at Coinbase". An exact name (or listed other name) always names the company.
 * While typing, the only company whose name starts with the search does too, unless the search holds a
 * job-title word ("sales" is not Salesforce). Several partial matches name no one company.
 */
export function companiesNamedBy(matched: readonly AdminCompany[], text: string): AdminCompany[] {
  const exact = matched.filter(company => isExactCompanyName(text, company.name, COMPANY_NAME_ALIASES[company.slug]));
  if (exact.length > 0) return exact;
  const q = normalizeCompanyName(text);
  const only = matched.length === 1 ? matched[0] : undefined;
  if (!only || q.length < OWN_COMPANY_PREFIX_MIN || queryHasJobTitleWords(text)) return [];
  return normalizeCompanyName(only.name).startsWith(q) ? [only] : [];
}

/**
 * D-514/D-441 (BUG-2671): the place as the seeker typed it. `splitTrailingLocation` folds its place for
 * matching; the answer and the heading keep the typed words ("Bengaluru", not "bengaluru"), falling back
 * to the folded place when the tail cannot be found.
 */
function typedPlace(query: string, folded: string): string {
  // D-862: a bare whole-query place ("san francisco", "San Francisco") keeps the typed words.
  if (foldLocation(query) === folded) return query.trim();
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  for (let size = Math.min(5, tokens.length - 1); size >= 1; size -= 1) {
    const tail = tokens.slice(-size).join(" ");
    if (foldLocation(tail) === folded) return tail;
  }
  // D-815: the place may be the leading words instead ("Bengaluru software engineer").
  for (let size = Math.min(5, tokens.length - 1); size >= 1; size -= 1) {
    const head = tokens.slice(0, size).join(" ");
    if (foldLocation(head) === folded) return head;
  }
  return folded;
}

/**
 * D-966: the words as a leading place plus a company name ("london stripe" -> query "stripe",
 * location "london"). Reuses splitLeadingLocation with a title word appended so the same gazetteer
 * guards decide what is a place; the caller confirms the rest names a listed company exactly.
 */
async function splitLeadingPlaceCompany(phrase: string, isCompanyName?: (word: string) => boolean): Promise<{ query: string; location: string } | null> {
  const tokens = phrase.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2) return null;
  let split: { query: string; location: string } | null = null;
  try { split = await splitLeadingLocation(`${phrase} engineer`, undefined, isCompanyName ? { isCompanyName } : undefined); } catch { return null; }
  if (!split || !split.query.toLowerCase().endsWith(" engineer")) return null;
  const query = split.query.slice(0, -" engineer".length).trim();
  if (!query) return null;
  return { query, location: split.location };
}

/**
 * D-868: whether a place split that names a listed company should read as the company instead. The "at"
 * connector ("engineer at sofi") always prefers the company; a role word beside the company or the "in"
 * form ("sofi engineer", "engineer in sofi") prefers it only when the split location is a gazetteer alias,
 * not the place's own name, so "engineer in phoenix" stays the city.
 */
async function companyPlaceAliasWins(query: string, split: { query: string; location: string }, companies: readonly { name: string }[]): Promise<boolean> {
  if (!queryHasJobTitleWords(query)) return false;
  const location = normalizeCompanyName(split.location);
  if (!location) return false;
  const atConnector = stripRoleAtConnector(query) !== query;
  if (!atConnector && !(await isPlaceAliasOnly(split.location))) return false;
  return companies.some(company => normalizeCompanyName(company.name) === location);
}

/** D-868: "engineer in sofi" -> "engineer sofi" when the place split names a listed company; other queries unchanged. */
function companyPlaceQuery(query: string, split: { query: string; location: string }): string {
  const tokens = query.trim().split(/\s+/).filter(Boolean);
  const locationTokens = split.location.split(" ");
  if (tokens.length <= locationTokens.length) return query;
  const tail = tokens.slice(tokens.length - locationTokens.length);
  if (foldLocation(tail.join(" ")) !== split.location) return query;
  const before = tokens.slice(0, tokens.length - locationTokens.length);
  if (before.length < 2 || before[before.length - 1]?.toLowerCase() !== "in") return query;
  return [...before.slice(0, -1), ...tail].join(" ");
}

/**
 * D-813: the words before a trailing place when the query is a leading "remote" phrase. "remote in india"
 * and "remote jobs in india" have no title words; "remote engineer in india" keeps "engineer" as the title
 * search. D-830: "remote work in india", "remote work jobs in india" and "work remote in india" are the
 * same leading remote phrase. D-861: a D-796 remote-work phrase ("work from home", "wfh", "work from
 * anywhere", with optional job-search words or a "remote" word) before the place is the same Remote work
 * mode in that place; its remaining role words ("work from home engineer in india") stay the title search.
 * D-957: a role before a trailing "remote [job-search word]" ("engineer remote jobs in india", "software
 * engineer remote jobs in usa") is the same Remote work mode in that place, with the role words as the
 * title search.
 * Null when the words before the place are not a remote phrase.
 */
function remoteInPlaceQuery(splitQuery: string): { query: string } | null {
  const tokens = splitQuery.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;
  const first = tokens[0]!.toLowerCase();
  const second = tokens[1]?.toLowerCase() ?? "";
  const leadingRemote = first === "remote" || (first === "work" && second === "remote");
  if (!leadingRemote) {
    if (isRemoteJobsQuery(splitQuery)) return { query: "" };
    const phrase = splitLeadingRemote(splitQuery);
    if (phrase) return { query: phrase.query };
    const roleRemote = roleRemotePlaceQuery(splitQuery);
    return roleRemote ? { query: roleRemote.query } : null;
  }
  if (isBareRemotePhrase(splitQuery) || isRemoteJobsQuery(splitQuery)) return { query: "" };
  const leading = splitLeadingRemote(splitQuery);
  return leading ? { query: leading.query } : null;
}

/** D-597: remove only a leading description frame. Keep the subject verbatim (including C++/.NET)
 * so the usual title reader still requires every term, rather than guessing which word to drop. */
function descriptionTitleQuery(text: string, companies: readonly AdminCompany[]): string | null {
  const compact = text.trim().replace(/\s+/g, " ");
  const clause = compact.replace(/^(?:i want to|i(?: would|['’]d) like to|(?:i(?: am|['’]m) )?looking (?:to|for)|(?:where )?i can) /i, "");
  const subject = clause.replace(/^(?:build(?:ing)?|creat(?:e|ing)|improv(?:e|ing)|maintain(?:ing)?|scal(?:e|ing)|manag(?:e|ing)|develop(?:ing)?|automat(?:e|ing)|work(?:ing)? (?:on|with)) /i, "");
  if (subject === compact || /(?:^| )(?:at|for)(?: |$)/i.test(subject)) return null;
  const words = tokenizeJobTitleWords(subject);
  if (!words.length || words.length > MAX_JOB_TITLE_GROUPS) return null;

  // A verb may actually name the employer ("Scale AI engineer"). Never strip that name or alias.
  const phrase = `${normalizeCompanyName(clause)} `;
  const remaining = normalizeCompanyName(subject);
  const namesCompany = (name: string) => {
    const company = normalizeCompanyName(name);
    return company.length > 0 && (phrase.startsWith(`${company} `) || remaining === company);
  };
  if (companies.some(company => namesCompany(company.name) || COMPANY_NAME_ALIASES[company.slug]?.some(namesCompany))) return null;
  return subject;
}

/**
 * The one answer. A URL resolves to its company (the preview's domain first,
 * then the host after the work-domain rules); text answers with directory
 * companies, worldwide candidates and open catalog jobs. Every branch parses
 * with the shared strict schema before it leaves.
 */
/**
 * `correctTypos` (SEARCH-company-typos, D-498; GET /api/search?typos=1, the public MCP): when the words name no
 * directory company, find no job and hold no job-title word, a clear company-name typo answers as a search for that
 * company (`correctedQuery`), and an unclear one adds up to three `suggestions`. Off, the answer is unchanged.
 * `locationDefault` (D-514/D-441, BUG-2671; GET /api/search?locDefault=1): `location` is the connection's
 * country default. A saved location is also only a default: a place or a work-mode phrase typed in the words
 * splits from the phrase and wins over either (D-1057, amending D-463/D-813).
 * `exact` (D-773 "Search instead", GET /api/search?exact=1): search the typed words exactly, with no
 * company-name typo correction and no job-search word strip (D-783).
 */
export async function runUniversalSearch(rawQuery: string, deps: UniversalSearchDeps, clientKey?: string, location?: string, locationDetails = false, correctTypos = false, locationDefault = false, offset?: number, exact = false): Promise<SearchResponse> {
  const typedQuery = rawQuery.trim();
  let query = typedQuery;
  const shape = classifySearchInput(query);
  const snapshot = await deps.loadDirectory();
  let catalogState: SearchResponse["catalogState"] = deps.catalogEnabled() ? "ok" : "unavailable";
  let locationResult: SearchResponse["locationResult"];
  // D-1057: a saved location is a default like the connection's country default, so the phrase readers run.
  // exact=1 still searches the typed words and keeps them literal (D-773).
  const readPhrases = !exact || !location || locationDefault;

  if (shape !== "text") {
    const url = completeTargetRoleUrl(query);
    const host = hostOf(url);
    const canonicalUrl = isValidTargetRoleUrl(url) ? canonicalJobApplyUrl(url) : null;
    let jobLink: SearchJobLink | null = null;
    let previewFailed = false;
    let jobs: SearchJobHit[] = [];
    let updatedAt: string | undefined;
    let owner: AdminCompany | undefined;
    let ownJobPage = false;
    const forbidden = host ? isForbiddenJobLinkHost(host) : false;
    const board = host && !forbidden ? permittedJobBoardFromUrl(url) : null;
    if (shape === "job-link" && isValidTargetRoleUrl(url) && canonicalUrl) {
      let exact: CatalogJobRow | undefined;
      // SEARCH-own-job-page-link (D-866): a SkipWait job page URL names a catalog job by its id, never
      // the skipwait.me directory company; resolve it from the catalog before any posting read.
      const ownJobId = ownJobPageId(canonicalUrl);
      ownJobPage = ownJobId !== null;
      if (ownJobId !== null) {
        if (deps.findCatalogJobById && deps.catalogEnabled()) {
          try {
            const row = await deps.findCatalogJobById(ownJobId);
            if (row) [exact] = createCatalogRowValidator().validate([row]);
          } catch (error) {
            catalogState = "unavailable";
            if (!(error instanceof SearchRecoveryError && error.reported)) {
              reportSearchFailure(error instanceof SearchRecoveryError ? error.failure : "catalog_read");
            }
          }
        }
      }
      if (ownJobId === null && deps.findCatalogJobByUrl && deps.catalogEnabled()) {
        try {
          exact = await deps.findCatalogJobByUrl(canonicalUrl);
        } catch (error) {
          catalogState = "unavailable";
          if (!(error instanceof SearchRecoveryError && error.reported)) {
            reportSearchFailure(error instanceof SearchRecoveryError ? error.failure : "catalog_read");
          }
        }
      }
      // SEARCH-board-job-link (D-763): a permitted board job URL with a provider, board token and job id
      // answers from the open catalog row by that identity (the lookup the preview route uses) before the
      // posting read, which a board's cross-site redirect defeats. The exact applyUrl match stays first.
      if (ownJobId === null && !exact && catalogState === "ok" && board?.isJobUrl && board.externalId && deps.findCatalogJobByBoard) {
        try {
          const row = await deps.findCatalogJobByBoard({ provider: board.provider, boardToken: board.boardToken, externalId: board.externalId });
          if (row) [exact] = createCatalogRowValidator().validate([row]);
        } catch (error) {
          catalogState = "unavailable";
          if (!(error instanceof SearchRecoveryError && error.reported)) {
            reportSearchFailure(error instanceof SearchRecoveryError ? error.failure : "catalog_read");
          }
        }
      }
      if (exact && exact.closedAt === null) {
        // 1. Exact catalog match on the canonical apply URL: that job.
        updatedAt = exact.updatedAt ?? undefined;
        owner = snapshot.companies.find(company => company.id === exact.companyId || company.slug === exact.companySlug);
        if (locationDetails && location) {
          try {
            const matches = (await loadJobPlaceResolver()).matcher(location);
            const locationMatch = matches(exact.locations, exact.workMode);
            jobs = [jobHit({ ...exact, locationMatch }, snapshot.presentIds, locationDetails)];
            locationResult = { location, state: locationMatch ? "matched" : "none" };
          } catch {
            catalogState = "unavailable";
            locationResult = { location, state: "unavailable" };
            reportSearchFailure("location_resolver");
          }
        } else {
          jobs = [jobHit(exact, snapshot.presentIds, false)];
        }
      } else if (ownJobId !== null) {
        // SEARCH-own-job-page-link (D-866): a closed or unknown SkipWait job page URL answers honestly
        // with the real company (or none), never the skipwait.me directory company.
        if (exact) {
          owner = snapshot.companies.find(company => company.id === exact.companyId || company.slug === exact.companySlug);
          jobLink = searchJobLinkSchema.parse({
            url: canonicalUrl,
            companySlug: owner?.slug ?? null,
            companyName: owner?.name ?? exact.companyName ?? null,
            roleTitle: exact.title.trim() || null,
            employerConfidence: "verified",
            status: "unreachable",
          });
        } else {
          jobLink = searchJobLinkSchema.parse({
            url: canonicalUrl, companySlug: null, companyName: null, roleTitle: null,
            employerConfidence: "unreachable", status: "unreachable",
          });
        }
      } else if (forbidden) {
        // 4. A host we may not read: never fetched to check; the company comes only from the link text when unambiguous.
        owner = companyForForbiddenHostLink(url, snapshot);
      } else if (deps.readJobPosting) {
        // 2 and 3. A permitted board's job URL or a page on the company's own domain: read that one posting.
        const ownDomain = Boolean(host && directEmployerDomainFromTargetUrl(url));
        if (board?.isJobUrl || ownDomain) {
          let posting: JobPostingRead | undefined;
          try { posting = await deps.readJobPosting(canonicalUrl); } catch { posting = undefined; }
          if (posting) {
            owner = companyForPosting(posting, snapshot, board?.boardToken);
            if (board?.isJobUrl && deps.queueJobBoard) {
              try { await deps.queueJobBoard(board.boardUrl); } catch { /* queueing never fails the answer */ }
            }
            jobLink = searchJobLinkFromPosting(posting, owner, ownDomain ? "direct-domain" : owner ? "verified" : "ambiguous");
          } else {
            owner = host ? companyForHost(snapshot, host) : undefined;
          }
        } else {
          owner = host ? companyForHost(snapshot, host) : undefined;
        }
      } else {
        // Existing preview path, kept for callers that supply no JobPosting reader.
        try {
          jobLink = searchJobLinkSchema.parse(jobLinkOf(await deps.preview(url), snapshot));
          if (board?.isJobUrl && deps.queueJobBoard && jobLink.status === "fresh") {
            try { await deps.queueJobBoard(board.boardUrl); } catch { /* queueing never fails the answer */ }
          }
        } catch {
          reportSearchFailure("job_link_preview");
          previewFailed = true;
          jobLink = null;
        }
        owner = (jobLink?.companySlug ? snapshot.companies.find(company => company.slug === jobLink?.companySlug) : undefined)
          ?? (host ? companyForHost(snapshot, host) : undefined);
      }
    } else if (shape === "job-link" && !forbidden) {
      owner = host ? companyForHost(snapshot, host) : undefined;
    }
    owner ??= host && !forbidden && !ownJobPage ? companyForHost(snapshot, host) : undefined;
    // SEARCH-careers-page-url (D-819): a pasted careers page URL on a directory company's own domain
    // ("https://stripe.com/careers") resolves the company but no specific job; answer it like a company
    // website (D-768): the company's own open jobs, total/nextOffset and location ranking.
    const careersPageFallback = shape === "job-link" && !forbidden && !board?.isJobUrl
      && jobs.length === 0 && !jobLink && !previewFailed
      && Boolean(owner) && Boolean(host && directEmployerDomainFromTargetUrl(url));
    if (careersPageFallback) jobLink = null;
    const websiteShape = shape === "company-website" || careersPageFallback;
    // D-768: a pasted company website answers like a typed company name: its own open jobs first,
    // with the same page read, total/nextOffset and location ranking.
    let pageTotal: number | undefined;
    let pageLocalTotal: number | undefined;
    let pageUpdatedAt: string | undefined;
    if (websiteShape && owner && deps.catalogEnabled()) {
      const validator = createCatalogRowValidator();
      const own = [owner.id];
      try {
        if (offset !== undefined) {
          const page = await rankedSearchPage(deps, owner.name, offset, location, own, validator);
          pageTotal = page.total;
          pageLocalTotal = page.localTotal;
          pageUpdatedAt = page.updatedAt;
          jobs = page.jobs.map(row => jobHit(row, snapshot.presentIds, locationDetails));
        } else {
          const rows = await rankedSearchJobs(deps, owner.name, location, own, validator);
          jobs = rows.map(row => jobHit(row, snapshot.presentIds, locationDetails));
          updatedAt = latestUpdatedAt(rows);
        }
        if (pageUpdatedAt) updatedAt = pageUpdatedAt;
        if (locationDetails && location) {
          const locationMatched = offset !== undefined
            ? (pageLocalTotal !== undefined ? pageLocalTotal > 0 : jobs.some(job => job.locationMatch === true))
            : jobs.some(job => job.locationMatch === true);
          locationResult = { location, state: catalogState === "unavailable" ? "unavailable" : locationMatched ? "matched" : "none" };
        }
      } catch (error) {
        catalogState = "unavailable";
        if (!(error instanceof SearchRecoveryError && error.reported)) {
          reportSearchFailure(error instanceof SearchRecoveryError ? error.failure : "catalog_read");
        }
      }
    }
    let discovered: DiscoveredCompany[] = [];
    let discoveryState: "ok" | "degraded" | undefined;
    if (!owner && host && !forbidden && !board && !ownJobPage) {
      const workDomain = workDomainFor(host);
      const brand = shape === "company-website" ? getDomainWithoutSuffix(workDomain) : null;
      const label = brand ?? workDomain.split(".")[0] ?? "";
      const outcome = await discoverSafely(deps, label, clientKey);
      discoveryState = outcome.state;
      const candidates = discoveredOnly(snapshot, { companies: outcome.discovered, degraded: outcome.state === "degraded" });
      discovered = candidates.filter(candidate => domainMatches(host, candidate.domain) || domainMatches(workDomain, candidate.domain));
      if (!discovered.length && brand) {
        const match = candidates.find(candidate => getDomainWithoutSuffix(candidate.domain) === brand);
        if (match) discovered = [match];
      }
    }
    // D-775: a dotted technical skill ("Node.js", "Next.js", "React.js", "Vue.js") is read as a bare host
    // by classifySearchInput but resolves no directory owner, board or discovered company; answer it through
    // the text branch like any job title instead of an empty company-website dead end. A real unknown domain
    // (salesforce.com, stripe.com, careers.zalando.co.uk) keeps today's website answer.
    const skillWebsiteFallback = shape === "company-website" && !owner && !board && !forbidden
      && discovered.length === 0 && queryHasTechnicalSkill(query);
    if (!skillWebsiteFallback) {
      const websiteJobs = websiteShape && owner && deps.catalogEnabled();
      const pagedJobs = websiteJobs ? jobs : offset !== undefined ? jobs.slice(offset, offset + SEARCH_JOB_LIMIT) : jobs;
      const total = pageTotal ?? jobs.length;
      return searchResponseSchema.parse({
        kind: websiteShape ? "company-website" : shape,
        query,
        companies: owner ? [companyHit(owner, snapshot.presentIds)] : [],
        discovered,
        ...(discoveryState ? { discoveryState } : {}),
        jobLink,
        jobs: pagedJobs,
        catalogState,
        ...(updatedAt ? { updatedAt } : {}),
        ...(locationResult ? { locationResult } : {}),
        ...(offset !== undefined ? { total, nextOffset: searchNextOffset(offset, pagedJobs.length, total) } : {}),
      });
    }
  }

  const bySlug = new Map(snapshot.companies.map(company => [company.slug, company]));
  // SEARCH-tech-skill-queries (D-775): a technical skill is never a company name by its stripped letters
  // ("C++" -> "c" would match every C company; ".NET" -> "net" would match Netgear). Strip only the skill
  // spellings; any company word typed beside them ("stripe C++") still matches.
  const matchedFor = (text: string) => {
    const companyText = queryHasTechnicalSkill(text) ? stripTechnicalSkillTerms(text) : text;
    if (!companyText) return [];
    return searchCompanies(snapshot.companies, companyText)
      .map(company => bySlug.get(company.slug))
      .filter((company): company is AdminCompany => company !== undefined)
      .slice(0, SEARCH_COMPANY_LIMIT);
  };
  // SEARCH-place-typo-query (D-960): a listed company name is never corrected into a place
  // ("engineer at google", "google engineer", "jobs at google").
  const isListedCompanyWord = (word: string): boolean =>
    snapshot.companies.some(company => isExactCompanyName(word, company.name, COMPANY_NAME_ALIASES[company.slug]));
  // D-896: "jobs in stripe" / "engineer in stripe" — a trailing "in <listed company>" is the company, not
  // a place, when the head is a company-search or role phrase and the tail is not a real place (or is
  // only a place alias). The existing "at" readers answer the rewritten form. exact=1 keeps the typed-words
  // search, as it does for the D-843/D-870 readers.
  if (!exact) {
    const inCompany = await inCompanyAtQuery(query, {
      isListedCompany: text => snapshot.companies.some(company => isExactCompanyName(text, company.name, COMPANY_NAME_ALIASES[company.slug])),
      isKnownPlace: isKnownPlaceName,
      isPlaceAliasOnly,
    });
    if (inCompany) query = inCompany;
  }
  // D-441: "software engineer bengaluru" searches "software engineer" with Bengaluru first. A saved
  // location is a default, not a veto (D-1057), and so is the connection's country default (D-514); a place
  // typed in the words splits and wins over either (BUG-2671). exact=1 keeps the typed words. A company
  // whose own name ends with a place still matches whole.
  const whole = matchedFor(query);
  // D-862: a bare multi-word place ("san francisco", "new york", "bay area") is the Location filter with
  // no title words; a company the whole query names stays whole.
  let barePlace: string | null = null;
  if (readPhrases && whole.length === 0 && !exact) {
    try { barePlace = await barePlaceQuery(query); } catch { barePlace = null; }
  }
  let split: Awaited<ReturnType<typeof splitTrailingLocation>> = null;
  if (readPhrases && whole.length === 0 && !barePlace) {
    let splitFailed = false;
    try {
      split = await splitTrailingLocation(query, undefined, { isCompanyName: isListedCompanyWord });
    } catch {
      splitFailed = true;
      catalogState = "unavailable";
      reportSearchFailure("location_split");
    }
    // D-815: "london engineer", "bengaluru software engineer" — no trailing place, so try a leading one.
    if (!split && !splitFailed) {
      try {
        split = await splitLeadingLocation(query, undefined, { isCompanyName: isListedCompanyWord });
      } catch {
        catalogState = "unavailable";
        reportSearchFailure("location_split");
      }
    }
  }
  // D-868: "sofi engineer", "engineer at sofi", "engineer in sofi" — a company name that is also a place
  // alias is the company, not a place, when a role word sits beside it. "engineer in phoenix" stays the city.
  if (split && await companyPlaceAliasWins(query, split, snapshot.companies)) {
    query = companyPlaceQuery(query, split);
    split = null;
  }
  // D-979: a whole query that names a discovered company ("goldman sachs", "morgan stanley",
  // "wells fargo", "capital one", "bank of america") stays whole, never split into a place.
  let keptWholeDiscovery: Awaited<ReturnType<typeof discoverSafely>> | undefined;
  if (split && !exact && await companyNameSplitCandidate(query, split)) {
    const outcome = await discoverSafely(deps, query, clientKey);
    if (namesDiscoveredCompany(query, outcome.discovered)) {
      split = null;
      keptWholeDiscovery = outcome;
    }
  }
  let matched = whole.length > 0 || !split ? whole : matchedFor(split.query);
  let inline = whole.length === 0 && split ? split : null;
  let searchText = inline ? inline.query : query;
  let effectiveLocation = inline ? typedPlace(query, inline.location) : location;
  // D-843/D-870: "jobs at sofi", "careers at snyk", "jobs for google", "work at google" — a company
  // name that is also a place alias is the company, not a place, when the query starts with a
  // company-search phrase and the rest names a listed company. "jobs in phoenix" keeps the place reading.
  if (split && matched.length === 0 && !queryHasJobTitleWords(query)) {
    const stripped = stripCompanySearchWord(query);
    if (stripped) {
      const strippedMatched = matchedFor(stripped.query);
      const wordInName = strippedMatched.some(company => {
        const nameWords = normalizeCompanyName(company.name).split(" ");
        return stripped.words.some(word => nameWords.includes(word));
      });
      if (strippedMatched.length > 0 && !wordInName) {
        matched = strippedMatched;
        searchText = stripped.query;
        inline = null;
        effectiveLocation = location;
        split = null;
      }
    }
  }
  // D-813: "remote in india", "remote jobs in india", "remote engineer in india" — a leading "remote"
  // (optionally with a job-search word) plus "in <place>" or a trailing place is the Remote work mode in
  // that place. D-833: "bengaluru remote jobs", "new york remote openings" — the place-first order is
  // the same Remote work mode in that place. A saved location is a default, not a veto (D-1057), and
  // neither is the connection default (D-514); exact=1 still searches the typed words.
  let remotePlaceLocation: string | undefined;
  let splitWorkMode: "remote" | undefined;
  let splitLocation: string | undefined;
  let splitQuery: string | undefined;
  if (whole.length === 0 && !exact) {
    let place: string | undefined;
    let words = "";
    const knownPlace = async (candidatePlace: string): Promise<boolean> => {
      try { return await isKnownPlaceName(candidatePlace); } catch { return false; }
    };
    if (split) {
      const remotePlace = remoteInPlaceQuery(split.query);
      if (remotePlace) {
        place = typedPlace(query, split.location);
        words = remotePlace.query;
      } else if (split.location === "remote") {
        // D-915: "jobs in india remote", "engineer in india remote" — the trailing remote was read as
        // the location; an "in <place>" phrase before it is the place and the trailing remote the work mode.
        const inPlace = inPlaceRemoteQuery(query);
        if (inPlace && await knownPlace(inPlace.place)) {
          place = inPlace.place;
          words = inPlace.query;
        }
      } else {
        // D-957: "data analyst remote in india" — the splitter read the "remote in <place>" tail as the place;
        // when the words before "remote" are role words, that tail is the Remote work mode in <place>.
        const inRemote = remoteInPlace(split.location);
        const role = inRemote ? roleRemotePlaceQuery(`${split.query} remote`) : null;
        if (inRemote && role && await knownPlace(inRemote)) {
          place = typedPlace(query, foldLocation(inRemote));
          words = role.query;
        }
      }
    } else {
      const candidate = placeFirstRemoteQuery(query);
      if (candidate) {
        if (await knownPlace(candidate.place)) {
          place = candidate.place;
          words = candidate.query;
        } else {
          // D-971 (SEARCH-company-remote-role-query): "stripe remote software engineer" — the words
          // before "remote" name a listed company, not a place; keep the company and the role as the
          // search text ("stripe software engineer"), the same search as the company-and-role control.
          const companyFirst = companyFirstRemoteQuery(query);
          const companyMatches = companyFirst ? matchedFor(companyFirst.company) : [];
          if (companyFirst && companyMatches.some(company => isExactCompanyName(companyFirst.company, company.name, COMPANY_NAME_ALIASES[company.slug]))) {
            searchText = companyFirst.query;
          }
        }
      } else {
        // D-915: "jobs in india remote jobs" — no trailing-place split, so read the in-place remote phrase.
        const inPlace = inPlaceRemoteQuery(query);
        if (inPlace && await knownPlace(inPlace.place)) {
          place = inPlace.place;
          words = inPlace.query;
        }
      }
    }
    if (place !== undefined) {
      remotePlaceLocation = place;
      splitWorkMode = "remote";
      splitLocation = place;
      matched = [];
      searchText = words;
      // D-811/D-813: role words beside the phrase are the title search and the split words the client keeps.
      splitQuery = words || undefined;
      effectiveLocation = place;
      inline = words ? { query: words, location: place } : null;
    }
  }
  // D-777: "remote jobs", "remote roles", "remote work" — the Remote work mode with no title words. A
  // saved location is the default (D-1057), like the connection default (D-514), so the phrase wins over it;
  // exact=1 keeps the typed words.
  let remoteJobsLocation: string | undefined;
  if (remotePlaceLocation === undefined && whole.length === 0 && readPhrases) {
    const remoteJobs = isRemoteJobsQuery(query);
    if (remoteJobs) {
      remoteJobsLocation = remoteJobs.location;
      searchText = "";
      effectiveLocation = undefined;
      inline = null;
    }
  }
  // D-772: "remote data analyst", "remote jobs data analyst" — a leading "remote" is the place Remote,
  // not a required title word. A saved location is a default, not a veto (D-1057), like the connection
  // default (D-514); exact=1 keeps the typed words.
  if (remotePlaceLocation === undefined && whole.length === 0 && readPhrases) {
    const leading = splitLeadingRemote(searchText);
    if (leading) {
      searchText = leading.query;
      effectiveLocation = leading.location;
      inline = { query: leading.query, location: leading.location };
    }
  }
  // D-811: "hybrid jobs", "hybrid engineer", "onsite jobs", "on-site engineer", "work from office",
  // "in office jobs" — the phrase sets the Hybrid or On-site work mode; the remaining words are the
  // title search, and "in <place>" or a trailing place after a bare phrase is the D-798 place form.
  // D-857: a place before the phrase ("bengaluru hybrid jobs") is the Location filter, and so is a place
  // trailing the phrase's role words ("hybrid engineer in bengaluru"); both answer the work mode in that
  // place, as choosing the two filters does. A saved location is a default, not a veto (D-1057); exact=1
  // keeps the typed words.
  let workModePhrase: { mode: "hybrid" | "onsite"; query: string; location?: string } | undefined;
  let workModeSplitLocation: string | undefined;
  if (remoteJobsLocation === undefined && whole.length === 0 && readPhrases) {
    const phrase = splitWorkModePhrase(query);
    if (phrase) {
      if (phrase.query === "") {
        workModePhrase = { mode: phrase.mode, query: "" };
        searchText = "";
        effectiveLocation = undefined;
        inline = null;
      } else {
        const inPlace = /^in\s+(.+)$/i.exec(phrase.query);
        let place: string | undefined;
        try {
          const candidate = await splitTrailingLocation(query, undefined, { isCompanyName: isListedCompanyWord });
          if (candidate && isBareWorkModePhrase(candidate.query) === phrase.mode) {
            if (!inPlace || foldLocation(candidate.location) === foldLocation(inPlace[1]!)) place = inPlace ? inPlace[1]! : candidate.location;
          }
        } catch { place = undefined; }
        // D-857: a place before the phrase, when the phrase leaves only that place as its words.
        if (!place) {
          const candidate = placeFirstWorkModeQuery(query);
          let known = false;
          if (candidate) {
            try { known = await isKnownPlaceName(candidate.place); } catch { known = false; }
          }
          if (candidate && known) place = candidate.place;
        }
        if (place) {
          workModePhrase = { mode: phrase.mode, query: "", location: place };
          searchText = "";
          effectiveLocation = place;
          inline = null;
          workModeSplitLocation = place;
        } else {
          // D-857: a place trailing the phrase's role words ("hybrid engineer in bengaluru").
          let kept: { query: string; location: string } | null = null;
          try { kept = await splitTrailingLocation(phrase.query, undefined, { isCompanyName: isListedCompanyWord }); } catch { kept = null; }
          // D-857 remaining leg: a place leading the phrase's role words ("bengaluru hybrid
          // engineer", "bengaluru onsite engineer"), the same D-815 leading-place reading /jobs uses.
          let leadingPlace = false;
          if (!kept) {
            try { kept = await splitLeadingLocation(phrase.query, undefined, { isCompanyName: isListedCompanyWord }); } catch { kept = null; }
            if (kept && await companyPlaceAliasWins(query, kept, snapshot.companies)) kept = null;
            leadingPlace = kept !== null;
          }
          const role = kept?.query.trim() ?? "";
          let known = false;
          if (kept) {
            try { known = await isKnownPlaceName(kept.location); } catch { known = false; }
          }
          if (kept && known && role.length > 0) {
            const location = leadingPlace ? typedPlace(query, kept.location) : kept.location;
            workModePhrase = { mode: phrase.mode, query: role, location };
            searchText = role;
            effectiveLocation = location;
            inline = { query: role, location };
            workModeSplitLocation = location;
          } else {
            workModePhrase = { mode: phrase.mode, query: phrase.query };
            searchText = phrase.query;
            effectiveLocation = undefined;
            inline = null;
          }
        }
      }
    }
  }
  // D-795: "jobs in bengaluru", "bengaluru jobs", "openings in bengaluru" — a query of job-search words
  // plus a place is that place's jobs with no title words. A saved location is a default, not a veto
  // (D-1057). A company the typed words name ("google careers", "stripe careers") stays a company query,
  // and exact=1 searches the typed words.
  // D-862: a bare multi-word place ("san francisco", "new york", "bay area") takes the same path.
  let splitPlaceOnly = false;
  if (remotePlaceLocation === undefined && remoteJobsLocation === undefined && whole.length === 0 && matched.length === 0 && !exact) {
    let only: { place: string; remote: boolean } | null = null;
    if (barePlace) only = { place: typedPlace(query, barePlace), remote: false };
    if (!only && inline) only = placeOnlyJobQuery(query, effectiveLocation ?? inline.location);
    if (!only) {
      const candidate = leadingPlaceCandidate(query);
      if (candidate && matchedFor(candidate).length === 0) {
        try {
          const probe = await splitTrailingLocation(`jobs ${candidate}`, undefined, { isCompanyName: isListedCompanyWord });
          if (probe && foldLocation(probe.location) === foldLocation(candidate) && foldLocation(probe.query) === "jobs") {
            only = placeOnlyJobQuery(query, candidate);
          }
        } catch { /* optional leading-place probe */ }
      }
    }
    if (only) {
      splitPlaceOnly = true;
      searchText = "";
      inline = null;
      // D-897: a place-only split has no title words to search, so drop any splitQuery the phrase read.
      splitQuery = undefined;
      if (only.remote) {
        remoteJobsLocation = only.place;
        effectiveLocation = undefined;
      } else {
        effectiveLocation = only.place;
      }
    }
  }
  // D-765/D-870: "stripe careers", "google jobs", "jobs at stripe", "stripe job openings", "jobs for
  // stripe", "work at stripe", "stripe careers india" — when the whole
  // query names no company and no job title, strip the company-search word and answer as that company
  // (its own open jobs first via companiesNamedBy). The whole-query match always wins, and a word that
  // is part of a company's own name is never stripped.
  if (remotePlaceLocation === undefined && remoteJobsLocation === undefined && whole.length === 0 && matched.length === 0 && !queryHasJobTitleWords(query)) {
    const stripped = stripCompanySearchWord(searchText);
    if (stripped) {
      let strippedQuery = stripped.query;
      let strippedMatched = matchedFor(strippedQuery);
      let strippedInline: { query: string; location: string } | null = null;
      if (strippedMatched.length === 0 && readPhrases) {
        let strippedSplit: Awaited<ReturnType<typeof splitTrailingLocation>> = null;
        try {
          strippedSplit = await splitTrailingLocation(strippedQuery, undefined, { isCompanyName: isListedCompanyWord });
        } catch {
          catalogState = "unavailable";
          reportSearchFailure("location_split");
        }
        if (strippedSplit) {
          const splitMatched = matchedFor(strippedSplit.query);
          if (splitMatched.length > 0) {
            strippedMatched = splitMatched;
            strippedQuery = strippedSplit.query;
            strippedInline = { query: strippedSplit.query, location: strippedSplit.location };
          }
        }
      }
      const wordInName = strippedMatched.some(company => {
        const nameWords = normalizeCompanyName(company.name).split(" ");
        return stripped.words.some(word => nameWords.includes(word));
      });
      // D-852: the stripped words must name a listed company exactly; a role word that is only a
      // prefix or substring of a company name ("doctor" in Time Doctor) falls through to D-783.
      const exactCompany = strippedMatched.some(company => isExactCompanyName(strippedQuery, company.name, COMPANY_NAME_ALIASES[company.slug]));
      if (strippedMatched.length > 0 && exactCompany && !wordInName) {
        matched = strippedMatched;
        searchText = strippedQuery;
        if (strippedInline) {
          inline = strippedInline;
          effectiveLocation = typedPlace(stripped.query, strippedInline.location);
        } else if (inline) {
          inline = { query: strippedQuery, location: inline.location };
        }
      }
    }
  }
  // D-955: "jobs", "vacancies", "open positions" — a bare job-search phrase is the unfiltered jobs list,
  // keeping the chosen location; a company the words name (matched above) stays whole and exact=1 keeps
  // the typed words.
  let splitBareJobQuery: true | undefined;
  if (remotePlaceLocation === undefined && remoteJobsLocation === undefined && !splitPlaceOnly && matched.length === 0 && !exact && isBareJobSearchQuery(searchText)) {
    splitBareJobQuery = true;
    searchText = "";
    inline = null;
    splitQuery = undefined;
  }
  // D-783: "engineer jobs", "data analyst roles", "nurse job" — a job-search word beside a role is not a
  // required title word. Strip it when the whole query names no company and the kept words name none (a
  // company's own name is never stripped); "Remote roles"/"remote jobs" stay for the leading-remote split
  // and exact=1 ("Search instead") searches the typed words. Kept words pass through the inline-place
  // reading, so "engineer jobs in india" searches "engineer" in India.
  if (remoteJobsLocation === undefined && matched.length === 0 && !exact) {
    const stripped = stripJobSearchWord(searchText);
    const kept = stripped?.query.trim() ?? "";
    // D-852: only an exact company name (or alias) keeps the job-search word; a role word that is a
    // prefix or substring of a company name ("data" in Databricks, "sales" in Salesloft) still strips.
    const keptNamesCompany = stripped !== null && matchedFor(kept).some(company => isExactCompanyName(kept, company.name, COMPANY_NAME_ALIASES[company.slug]));
    if (stripped && kept.toLowerCase() !== "remote" && !keptNamesCompany) {
      let keptQuery = kept;
      let keptInline: { query: string; location: string } | null = inline;
      if (!keptInline && readPhrases) {
        // D-845: "jobs remote software engineer" — after the job-search word is stripped, a kept leading
        // remote phrase is the Remote place and the remaining words are the title search (D-772 guards).
        const leadingRemote = splitLeadingRemote(keptQuery);
        if (leadingRemote) {
          keptQuery = leadingRemote.query;
          keptInline = { query: leadingRemote.query, location: leadingRemote.location };
          effectiveLocation = leadingRemote.location;
        } else {
          // D-966: "<place> <company>" ("london stripe jobs", "london google jobs") is the company's
          // jobs in that place; the company wins over a trailing-place split that reads it as the place.
          const leadingCompany = await splitLeadingPlaceCompany(keptQuery, isListedCompanyWord);
          const leadingMatches = leadingCompany
            ? matchedFor(leadingCompany.query).filter(company => isExactCompanyName(leadingCompany.query, company.name, COMPANY_NAME_ALIASES[company.slug]))
            : [];
          if (leadingCompany && leadingMatches.length > 0) {
            keptQuery = leadingCompany.query;
            keptInline = { query: leadingCompany.query, location: leadingCompany.location };
            effectiveLocation = typedPlace(kept, leadingCompany.location);
            matched = leadingMatches;
          } else {
            let keptSplit: Awaited<ReturnType<typeof splitTrailingLocation>> = null;
            try {
              keptSplit = await splitTrailingLocation(keptQuery, undefined, { isCompanyName: isListedCompanyWord });
            } catch {
              catalogState = "unavailable";
              reportSearchFailure("location_split");
            }
            const splitMatches = keptSplit ? matchedFor(keptSplit.query) : [];
            const exactSplitCompany = keptSplit !== null && splitMatches.some(company => isExactCompanyName(keptSplit.query, company.name, COMPANY_NAME_ALIASES[company.slug]));
            if (keptSplit && (splitMatches.length === 0 || exactSplitCompany)) {
              keptQuery = keptSplit.query;
              keptInline = keptSplit;
              effectiveLocation = typedPlace(kept, keptSplit.location);
              if (exactSplitCompany) matched = splitMatches.filter(company => isExactCompanyName(keptSplit.query, company.name, COMPANY_NAME_ALIASES[company.slug]));
            }
          }
        }
      }
      searchText = keptQuery;
      splitQuery = keptQuery;
      if (keptInline) inline = { query: keptQuery, location: keptInline.location };
    }
  }
  // D-966: "london stripe" — a leading known place plus a listed company exactly, without a job-search
  // word; the company's jobs in that place, as the Company and Location filters would answer.
  if (remotePlaceLocation === undefined && remoteJobsLocation === undefined && !splitPlaceOnly && matched.length === 0 && !exact
    && inline === null && searchText === query) {
    const leading = await splitLeadingPlaceCompany(searchText, isListedCompanyWord);
    const leadingMatches = leading
      ? matchedFor(leading.query).filter(company => isExactCompanyName(leading.query, company.name, COMPANY_NAME_ALIASES[company.slug]))
      : [];
    if (leading && leadingMatches.length > 0) {
      matched = leadingMatches;
      searchText = leading.query;
      inline = { query: leading.query, location: leading.location };
      effectiveLocation = typedPlace(query, leading.location);
    }
  }
  // D-812: "full-time", "part time", "contract jobs", "internship" — a bare employment-type phrase is
  // the employment-type filter with no title words; exact=1 keeps the typed words, and any place split
  // above stays the Location filter (locationResult carries it without a query).
  let splitEmploymentType: JobsResultsEmploymentType | undefined;
  if (remotePlaceLocation === undefined && remoteJobsLocation === undefined && !splitPlaceOnly && matched.length === 0 && !exact) {
    const employment = splitEmploymentTypeQuery(searchText);
    if (employment) {
      splitEmploymentType = employment.employmentType;
      searchText = "";
      inline = null;
      splitQuery = undefined;
    }
  }
  // D-892: "fresher engineer", "entry level jobs", "junior engineer", "mid level engineer" — a
  // career-stage phrase is the job-level filter with the remaining words as the title search; any
  // place split above stays, and exact=1 keeps the typed words.
  let splitLevel: JobLevel | undefined;
  if (remotePlaceLocation === undefined && remoteJobsLocation === undefined && !splitPlaceOnly && splitEmploymentType === undefined && matched.length === 0 && !exact) {
    const stage = splitCareerStageQuery(searchText);
    if (stage) {
      splitLevel = stage.level;
      searchText = stage.query;
      if (stage.query) splitQuery = stage.query;
      else { inline = null; splitQuery = undefined; }
    }
  }
  // A failed optional source is attempted only once per request, including the typo pre-read.
  const validator = createCatalogRowValidator();
  const offsetRequested = offset !== undefined;
  const pageOffset = offset ?? 0;
  const readJobs = async (text: string, own: readonly number[] = [], pass: "primary" | "description" = "primary"): Promise<CatalogJobRow[]> => {
    if (catalogState === "unavailable") return [];
    try {
      return await rankedSearchJobs(deps, text, effectiveLocation, own, validator, remoteJobsLocation || remotePlaceLocation ? "remote" : workModePhrase ? workModePhrase.mode : splitPlaceOnly || splitBareJobQuery ? "place" : undefined, splitEmploymentType, splitLevel);
    } catch (error) {
      if (pass === "primary") catalogState = "unavailable";
      if (!(error instanceof SearchRecoveryError && error.reported)) {
        reportSearchFailure(error instanceof SearchRecoveryError ? error.failure : "catalog_read");
      }
      return [];
    }
  };
  let pageTotal = 0;
  let pageLocalTotal: number | undefined;
  let pageUpdatedAt: string | undefined;
  const readJobsPage = async (text: string, own: readonly number[] = [], pass: "primary" | "description" = "primary"): Promise<CatalogJobRow[]> => {
    if (catalogState === "unavailable") return [];
    try {
      const page = await rankedSearchPage(deps, text, pageOffset, effectiveLocation, own, validator, remoteJobsLocation || remotePlaceLocation ? "remote" : workModePhrase ? workModePhrase.mode : splitPlaceOnly || splitBareJobQuery ? "place" : undefined, splitEmploymentType, splitLevel);
      pageTotal = page.total;
      pageLocalTotal = page.localTotal;
      pageUpdatedAt = page.updatedAt;
      return page.jobs;
    } catch (error) {
      if (pass === "primary") catalogState = "unavailable";
      if (!(error instanceof SearchRecoveryError && error.reported)) {
        reportSearchFailure(error instanceof SearchRecoveryError ? error.failure : "catalog_read");
      }
      return [];
    }
  };
  // SEARCH-company-typos (D-498): only a search that found no company, no job and names no job title is a typo
  // candidate; the jobs read for that check is reused when nothing is corrected.
  // SEARCH-company-role-typos (D-835): a mixed company-and-role query ("stirpe engineer") forgives its company
  // words and keeps the role words; a bare name keeps D-498's whole-query correction.
  let typo: Pick<SearchResponse, "correctedQuery" | "suggestions"> = {};
  let uncorrectedJobs: CatalogJobRow[] | undefined;
  let typedDiscovery = keptWholeDiscovery;
  const titleWords = queryHasJobTitleWords(searchText);
  const mixedWords = titleWords ? mixedQueryWords(searchText) : null;
  if (remotePlaceLocation === undefined && remoteJobsLocation === undefined && !splitPlaceOnly && splitEmploymentType === undefined && splitLevel === undefined && correctTypos && !exact && matched.length === 0 && (!titleWords || mixedWords !== null)) {
    uncorrectedJobs = await readJobs(searchText);
    // SEARCH-manger-typo: a loose literal answer (jobs that match only part of the typed words, e.g.
    // "product" from "product manger") never wins over a clear role-word typo: correct the role words and
    // return correctedQuery with the corrected answer.
    const looseRoleTypo = uncorrectedJobs.length > 0 && correctedRoleQuery(snapshot.companies, searchText) !== null;
    if (uncorrectedJobs.length === 0 || looseRoleTypo) {
      // D-835: "stirpe software engineer" answers the Stripe software engineer jobs, the typed words undone by one link.
      const mixed = mixedWords ? correctedMixedCompanyQuery(snapshot.companies, searchText) : null;
      if (mixed) {
        searchText = mixed.correctedQuery;
        uncorrectedJobs = undefined;
        typo = { correctedQuery: mixed.correctedQuery };
      } else if (!titleWords && correctedRoleQuery(snapshot.companies, searchText) === null) {
        // #7865: a bare clear role-word typo ("desiner") is the role, never a company-name prefix typo
        // ("Deliveroo"); the role correction below owns it, exactly as /api/jobs/results does (#7697).
        const forgiven = searchCompaniesForgiving(snapshot.companies, searchText);
        // #3328: a real company of exactly the typed name is never corrected into a different listed one.
        if (forgiven.correctedQuery) {
          typedDiscovery = typedDiscovery ?? await discoverSafely(deps, searchText, clientKey);
          if (namesDiscoveredCompany(searchText, typedDiscovery.discovered)) forgiven.correctedQuery = undefined;
          else typedDiscovery = undefined;
        }
        if (forgiven.correctedQuery) {
          matched = forgiven.companies.slice(0, SEARCH_COMPANY_LIMIT);
          searchText = forgiven.correctedQuery;
          uncorrectedJobs = undefined;
          typo = { correctedQuery: forgiven.correctedQuery };
        } else if (forgiven.suggestions) {
          typo = { suggestions: forgiven.suggestions };
        }
      }
      // SEARCH-role-typos: when the company path corrected nothing (or the mixed correction still
      // leaves 0 jobs, e.g. "stirpe enginer"), forgive a clearly misspelled role word and re-run.
      if (!typo.correctedQuery && !typo.suggestions) {
        const roleCorrected = correctedRoleQuery(snapshot.companies, searchText);
        if (roleCorrected) {
          // The role-corrected words may still carry a company typo ("stirpe enginer" -> "stirpe engineer").
          const mixedAfterRole = queryHasJobTitleWords(roleCorrected) ? correctedMixedCompanyQuery(snapshot.companies, roleCorrected) : null;
          const corrected = mixedAfterRole?.correctedQuery ?? roleCorrected;
          searchText = corrected;
          uncorrectedJobs = undefined;
          typo = { correctedQuery: corrected };
        }
      }
    } else if (offsetRequested) {
      // The pre-read only proved jobs exist; the page at `offset` is read below.
      uncorrectedJobs = undefined;
    }
  }
  const companies = matched.map(company => companyHit(company, snapshot.presentIds));
  // D-500 follow-up: a search that names a directory company lists that company's own open jobs first.
  const own = companiesNamedBy(matched, searchText).map(company => company.id);
  let rankedJobs: CatalogJobRow[];
  if (offsetRequested) {
    if (uncorrectedJobs !== undefined && uncorrectedJobs.length === 0) {
      // The typo pre-read found no match: the page is empty and the count is zero.
      pageTotal = 0;
      rankedJobs = [];
    } else {
      rankedJobs = await readJobsPage(searchText, own);
    }
  } else {
    rankedJobs = uncorrectedJobs ?? await readJobs(searchText, own);
  }
  // D-597: a genuine zero, not a later empty page or a failed catalog. One optional read through
  // the same filters and ranking; failure is reported but leaves the successful empty answer intact.
  const description = shape === "text" && !exact && catalogState === "ok" && !rankedJobs.length && pageTotal === 0
    && !matched.length && !typedDiscovery && !typo.correctedQuery && !typo.suggestions
    ? descriptionTitleQuery(searchText, snapshot.companies) : null;
  if (description) {
    const read = offsetRequested ? readJobsPage : readJobs;
    rankedJobs = await read(description, own, "description");
  }
  // A job-title search (D-500) never waits on worldwide company discovery: the title vocabulary already
  // keeps loose Wikidata hits out of company-name classification, and a live Wikidata/Wikipedia round can
  // take seconds while the catalog answer is ready (JOBS-search-scale section 4.4: universal search p95
  // <= 300 ms). Company-name searches keep discovery exactly as before.
  const titleSearch = description !== null || remotePlaceLocation !== undefined || remoteJobsLocation !== undefined || workModePhrase !== undefined || splitPlaceOnly || splitBareJobQuery !== undefined || splitEmploymentType !== undefined || splitLevel !== undefined || queryHasJobTitleWords(searchText);
  const outcome = titleSearch ? { discovered: [], state: "ok" as const } : typedDiscovery ?? await discoverSafely(deps, searchText, clientKey);
  const discovered = discoveredOnly(snapshot, { companies: outcome.discovered, degraded: outcome.state === "degraded" });
  const jobs = rankedJobs.map(row => jobHit(row, snapshot.presentIds, locationDetails || remoteJobsLocation !== undefined || remotePlaceLocation !== undefined || workModePhrase?.location !== undefined));
  const remoteMode = remoteJobsLocation !== undefined || remotePlaceLocation !== undefined;
  const locationMatched = remoteMode || workModePhrase?.location !== undefined
    ? (offsetRequested ? pageTotal > 0 : rankedJobs.length > 0)
    : offsetRequested
      ? (pageLocalTotal !== undefined ? pageLocalTotal > 0 : rankedJobs.some(row => row.locationMatch === true))
      : rankedJobs.some(row => row.locationMatch === true);
  const responseLocation = remoteJobsLocation ?? workModePhrase?.location ?? effectiveLocation;
  locationResult = (locationDetails || remoteMode || workModePhrase?.location !== undefined) && responseLocation ? {
    location: responseLocation,
    state: catalogState === "unavailable" ? "unavailable" : locationMatched ? "matched" : "none",
    // D-759: the words the server actually searched when it split an inline place from the query.
    ...(inline ? { query: searchText } : {}),
  } : undefined;
  // SEARCH-job-title-word-company (D-802): a directory suggestion that only starts with or contains
  // a job-title word ("Salesloft" for "sales") must not flip the answer to company-name. Only an exact
  // name/alias directory match does; a non-job-title query still counts any directory match.
  const exactDirectoryMatches = queryHasJobTitleWords(searchText)
    ? matched.filter(company => isExactCompanyName(searchText, company.name, COMPANY_NAME_ALIASES[company.slug])).length
    : companies.length;
  const kind: SearchInputKind = classifyTextSearchKind(searchText, companies.length, discovered, exactDirectoryMatches);
  const updatedAt = (offsetRequested ? pageUpdatedAt : undefined) ?? latestUpdatedAt(rankedJobs);
  return searchResponseSchema.parse({
    kind,
    query: typedQuery,
    companies,
    discovered,
    ...(COMPANY_DISCOVERY_ENABLED && !titleSearch && normalize(searchText).length >= COMPANY_DISCOVERY_MIN_QUERY ? { discoveryState: outcome.state } : {}),
    jobLink: null,
    jobs,
    catalogState,
    ...(updatedAt ? { updatedAt } : {}),
    ...(locationResult ? { locationResult } : {}),
    ...(splitQuery ? { splitQuery } : workModePhrase?.query ? { splitQuery: workModePhrase.query } : {}),
    ...(splitWorkMode ? { splitWorkMode } : workModePhrase ? { splitWorkMode: workModePhrase.mode } : {}),
    ...(splitLocation ?? workModeSplitLocation ? { splitLocation: splitLocation ?? workModeSplitLocation } : {}),
    ...(splitEmploymentType ? { splitEmploymentType } : {}),
    ...(splitLevel ? { splitLevel } : {}),
    ...(splitPlaceOnly ? { splitPlaceOnly: true as const } : {}),
    ...(splitBareJobQuery ? { splitBareJobQuery: true as const } : {}),
    ...typo,
    // SEARCH-company-alias-abbreviations: a shorthand ("JPMC") resolved to a company says which one, so the page
    // can show "Showing JPMorgan Chase for JPMC." instead of presenting a company the person did not type.
    ...(typo.correctedQuery ? {} : (() => { const alias = aliasResolution(matched, searchText); return alias ? { aliasFor: alias } : {}; })()),
    ...(offsetRequested ? { total: pageTotal, nextOffset: searchNextOffset(pageOffset, rankedJobs.length, pageTotal) } : {}),
    ...(offsetRequested && effectiveLocation && pageLocalTotal !== undefined ? { locationTotal: pageLocalTotal } : {}),
  });
}

/** What the cache holds: the listed companies, assembled, and the domains that belong to them. */
type ListedDirectory = { companies: AdminCompany[]; domains: CompanyDomainRecord[] };

/**
 * The live directory read, built from a cached listing plus one live referrer read.
 *
 * DIRECTORY-list-cache (2 Jan 2027): this used to read both whole directory tables on every search, which is what made a
 * bounded pool refuse thirty concurrent searches. The two whole-table reads now happen at most once per
 * DIRECTORY_LIST_MAX_AGE_MS per process (companyDirectoryListCache.ts); the referrer read that decides presence stays
 * live, so presence is as fresh as it was before. `invalidate` is exposed for a caller in this process that has just
 * written the directory and should not wait out the bound.
 */
export function createDirectorySnapshotLoader(resolveSource: () => Promise<CompanyDirectorySource>, options: { maxAgeMs?: number; now?: () => number; log?: (line: string) => void } = {}) {
  const cache = createDirectoryListCache<ListedDirectory>({
    maxAgeMs: options.maxAgeMs ?? directoryListMaxAgeMs(),
    ...(options.now ? { now: options.now } : {}),
    ...(options.log ? { log: options.log } : {}),
    load: async () => {
      const source = await resolveSource();
      const [records, domains] = await Promise.all([source.loadCompanies(), source.loadDomains()]);
      const listed = records.filter(record => record.status === "listed");
      const ids = new Set(listed.map(record => record.id));
      const own = domains.filter(row => ids.has(row.companyId));
      return { companies: assembleCompanies(listed, own, new Set<number>()), domains: own };
    },
  });
  return {
    async load(): Promise<DirectorySnapshot> {
      const listed = await cache.get();
      const source = await resolveSource();
      const candidates = await source.loadReferrerCandidates(Array.from(new Set(listed.domains.map(row => row.domain.trim().toLowerCase()))));
      return { companies: listed.companies, presentIds: computePresentCompanyIds(listed.domains, candidates) };
    },
    invalidate: () => cache.invalidate(),
    state: () => cache.state(),
  };
}

const liveDirectory = createDirectorySnapshotLoader(resolveCompanySource);

// DIRECTORY-list-cache invalidation: a directory write in this process drops the snapshot immediately instead of
// waiting out the bound. The writers call directorySnapshotInvalidation.ts, which imports nothing, so this stays a
// registration rather than a cycle through the search module's imports.
registerDirectorySnapshotInvalidator(() => liveDirectory.invalidate());

/** The live directory read: cached listed rows plus the presence ids from one live referrer read. */
async function loadDirectorySnapshot(): Promise<DirectorySnapshot> {
  return liveDirectory.load();
}

/** MySQL's ICU class for "a letter or digit". Every pattern is a bound parameter, never SQL text. */
const SQL_ALNUM = "[:alnum:]";

/**
 * D-500 follow-up: the typed terms as one predicate, reading them the way the ranking does
 * (shared/jobTitleTerms.ts jobTitleTermPattern): whole words, compounds in any spelling, reviewed synonyms. A term
 * the title does not say may be a whole word of the company's name. Undefined for a search with no readable term.
 */
export function titleTermsSql(query: string, title: SQL, companyName: SQL): SQL | undefined {
  const patternsOf = (texts: readonly string[], whole: boolean) =>
    Array.from(new Set(texts.map(text => jobTitleTermPattern(text, SQL_ALNUM, whole)).filter((pattern): pattern is string => pattern !== null)));
  const plans = buildJobTitleTermPlans(query).map(plan => sql`(${sql.join(plan.map(group => {
    const inTitle = patternsOf(group.alternatives, false).map(pattern => sql`REGEXP_LIKE(${title}, ${pattern}, 'i')`);
    const inCompany = patternsOf(group.typed, true).map(pattern => sql`REGEXP_LIKE(${companyName}, ${pattern}, 'i')`);
    return sql`(${sql.join([...inTitle, ...(inCompany.length > 0 ? [sql`(${sql.join(inCompany, sql` AND `)})`] : [])], sql` OR `)})`;
  }), sql` AND `)})`);
  return plans.length > 0 ? sql`(${sql.join(plans, sql` OR `)})` : undefined;
}

/**
 * SEARCH-company-title-query (D-786): one reading of a mixed company-and-role query where a term group is the
 * company's name (whole words) while the other groups of the same reading match the title alone. The patterns
 * are the LIKE branch's own (titleTermsSql), so "openai engineer" reads the same in both branches.
 */
export interface MixedCompanyTermGroup {
  /** Whole-word patterns read against the listed company's name. */
  companyPatterns: string[];
  /** The other groups of the same reading, each with the title patterns one of which must match. */
  titleGroups: string[][];
}

/** The mixed term groups of a search; single-word searches keep their existing company-name path. */
export function mixedCompanyTermGroups(query: string): MixedCompanyTermGroup[] {
  const patternsOf = (texts: readonly string[], whole: boolean) =>
    Array.from(new Set(texts.map(text => jobTitleTermPattern(text, SQL_ALNUM, whole)).filter((pattern): pattern is string => pattern !== null)));
  const groups: MixedCompanyTermGroup[] = [];
  for (const plan of buildJobTitleTermPlans(query)) {
    if (plan.length < 2) continue;
    for (let index = 0; index < plan.length; index += 1) {
      const group = plan[index];
      if (!group) continue;
      const companyPatterns = patternsOf(group.typed, true);
      if (companyPatterns.length === 0) continue;
      const titleGroups = plan.filter((_, other) => other !== index).map(other => patternsOf(other.alternatives, false));
      if (titleGroups.some(patterns => patterns.length === 0)) continue;
      groups.push({ companyPatterns, titleGroups });
    }
  }
  return groups;
}

/**
 * The full-text branch's mixed match: for each term group that matches a listed company's name, the company's
 * jobs whose title says the other groups of that reading. `companyIdsFor` reads the ids from the small
 * directory table (bounded), so the title REGEXP only checks the matched company's own rows; no REGEXP scan runs
 * over catalogJobs. Undefined when no group names a listed company.
 */
export async function mixedCompanyTermMatchSql(
  query: string,
  columns: { title: SQL; companyId: SQL },
  companyIdsFor: (companyPatterns: readonly string[]) => Promise<readonly number[]> | readonly number[],
): Promise<SQL | undefined> {
  const groups = mixedCompanyTermGroups(query);
  const lookups = new Map<string, Promise<readonly number[]>>();
  const idsOf = (patterns: readonly string[]) => {
    const key = patterns.join("\u0000");
    let lookup = lookups.get(key);
    if (!lookup) {
      lookup = Promise.resolve(companyIdsFor(patterns));
      lookups.set(key, lookup);
    }
    return lookup;
  };
  const resolved = await Promise.all(groups.map(async group => ({ group, ids: await idsOf(group.companyPatterns) })));
  const matches: SQL[] = [];
  for (const { group, ids } of resolved) {
    if (ids.length === 0) continue;
    const titleMatch = and(...group.titleGroups.map(patterns =>
      or(...patterns.map(pattern => sql`REGEXP_LIKE(${columns.title}, ${pattern}, 'i')`))));
    if (!titleMatch) continue;
    const matched = and(inArray(columns.companyId, [...ids]), titleMatch);
    if (matched) matches.push(matched);
  }
  return matches.length > 0 ? or(...matches) ?? undefined : undefined;
}

/** SEARCH-api-paging: a position no LOCATE returns; the ranking's "not found". */
const RANK_POSITION_NONE = 999_999;

/** A word that reads as a whole word only (short, numeric or a reviewed synonym stem). */
function isShortTermToken(token: string): boolean {
  return token.length <= 2 || /^\d+$/.test(token);
}

/**
 * SEARCH-api-paging: a reviewed synonym stem ("dev", "design", "sde", "mgr") reads as a whole word, never as
 * the start of another word. Derived from the shared term groups, never a second synonym list.
 */
function isSynonymStemToken(token: string): boolean {
  const alternatives = buildJobTitleTermGroups(token)[0] ?? [];
  if (alternatives.length <= 1) return false;
  if (token.length <= 3) return true;
  return alternatives.some(alternative => alternative !== token && normalizeTitleText(alternative).startsWith(token));
}

/** Whether a normalized alternative must end where a title word ends (the ranking's endsAtWordEnd). */
function alternativeEndsAtWordEnd(alternative: string): boolean {
  const tokens = tokenizeJobTitleWords(alternative);
  const first = tokens[0];
  if (!first) return false;
  return tokens.length > 1 || isShortTermToken(first) || isSynonymStemToken(first) || isTechnicalSkillTerm(first);
}

/** The ranking's phraseAliasVariants: the last typed word as its longer reviewed synonym ("dev" → "developer"). */
function phraseAliasPhrases(typedWords: readonly string[]): string[] {
  const stem = typedWords[typedWords.length - 1];
  if (!stem || !isSynonymStemToken(stem)) return [];
  const aliases = new Set<string>();
  for (const alternative of buildJobTitleTermGroups(stem)[0] ?? []) {
    const normalized = normalizeTitleText(alternative);
    if (normalized !== stem && normalized.startsWith(stem) && !normalized.includes(" ")) aliases.add(normalized);
  }
  const prefixWords = typedWords.slice(0, -1);
  return Array.from(aliases, alias => [...prefixWords, alias].join(" "));
}

/** One phrase as a word-start regex over a normalized title; null when it has no letter or digit. */
function phraseRegex(words: readonly string[]): string | null {
  const patterns = words.map(word => jobTitleTermPattern(word, SQL_ALNUM, false));
  if (patterns.length === 0 || patterns.some(pattern => pattern === null)) return null;
  return patterns.join(`[^${SQL_ALNUM}]+`);
}

/** A raw phrase (no readable word) as a regex over a lowercased title. */
function rawPhraseRegex(rawCompact: string): string {
  const escaped = rawCompact.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `(?<![${SQL_ALNUM}])${escaped}`;
}

/** One term plan's match and 3/4 rank (in order or any order), reading positions as findTermPosition does. */
function termPlanRankSql(plan: readonly JobTitleTermGroup[], normTitle: SQL, companyName: SQL): { matched: SQL; rank: SQL } | undefined {
  if (plan.length === 0) return undefined;
  const groups = plan.map(group => {
    const positions: SQL[] = [];
    for (const alternative of group.alternatives) {
      const target = normalizeTitleText(alternative);
      if (!target) continue;
      const wholeEnd = alternativeEndsAtWordEnd(alternative);
      const haystack = wholeEnd ? sql`CONCAT(' ', ${normTitle}, ' ')` : sql`CONCAT(' ', ${normTitle})`;
      const needle = wholeEnd ? sql`CONCAT(' ', ${target}, ' ')` : sql`CONCAT(' ', ${target})`;
      positions.push(sql`COALESCE(NULLIF(LOCATE(${needle}, ${haystack}), 0), ${RANK_POSITION_NONE})`);
    }
    const bestPos = positions.length === 0 ? sql`${RANK_POSITION_NONE}` : positions.length === 1 ? positions[0] : sql`LEAST(${sql.join(positions, sql`, `)})`;
    const inTitle = sql`${bestPos} < ${RANK_POSITION_NONE}`;
    const companyPatterns = group.typed.map(word => jobTitleTermPattern(word, SQL_ALNUM, true)).filter((pattern): pattern is string => pattern !== null);
    const inCompany = companyPatterns.length === group.typed.length && companyPatterns.length > 0
      ? and(...companyPatterns.map(pattern => sql`REGEXP_LIKE(${companyName}, ${pattern}, 'i')`))
      : undefined;
    const matched = inCompany ? sql`(${inTitle} OR ${inCompany})` : inTitle;
    return { bestPos, matched };
  });
  const matched = and(...groups.map(group => group.matched));
  if (!matched) return undefined;
  const orderPairs: SQL[] = [];
  for (let i = 0; i < groups.length; i += 1) {
    for (let j = i + 1; j < groups.length; j += 1) {
      const left = groups[i].bestPos;
      const right = groups[j].bestPos;
      orderPairs.push(sql`(${left} = ${RANK_POSITION_NONE} OR ${right} = ${RANK_POSITION_NONE} OR ${left} <= ${right})`);
    }
  }
  const inOrder = orderPairs.length > 0 ? and(...orderPairs) : undefined;
  const rank = inOrder ? sql`(CASE WHEN ${inOrder} THEN 3 ELSE 4 END)` : sql`3`;
  return { matched, rank };
}

/** The location rank (5): a location holds the phrase, read as the ranking reads it. */
function locationRankSql(canonicalQuery: string, words: readonly string[], locations: SQL): SQL | undefined {
  const phrase = phraseRegex(words);
  if (!phrase) return undefined;
  const raw = sql`REGEXP_LIKE(LOWER(${locations}), ${`"[^"]*${phrase}[^"]*"`}, 'i')`;
  if (!canonicalQuery) return raw;
  const normLocations = sql`TRIM(REGEXP_REPLACE(LOWER(${locations}), '[^[:alnum:]]+', ' '))`;
  const ends = alternativeEndsAtWordEnd(words[words.length - 1] ?? "");
  const canonical = sql`CONCAT(' ', ${normLocations}, ' ') LIKE ${ends ? `% ${canonicalQuery} %` : `% ${canonicalQuery}%`}`;
  return or(raw, canonical) ?? raw;
}

/**
 * SEARCH-tech-skill-queries (D-775): the normalized title with every reviewed skill spelling rewritten to
 * its canonical token, so "C++ Developer", "CPP Engineer" and "C++" rank against the same phrase the
 * canonical alternative carries. Built from bound parameters and the shared skill table only.
 */
function technicalSkillCanonicalTitle(title: SQL): SQL {
  let expression = sql`LOWER(${title})`;
  for (const { pattern, replacement } of technicalSkillSqlReplacements(SQL_ALNUM)) {
    expression = sql`REGEXP_REPLACE(${expression}, ${pattern}, ${replacement})`;
  }
  return expression;
}

/**
 * SEARCH-api-paging: the plain search's ranked order as one SQL expression, so a page at any offset is a
 * contiguous slice of the same total order (no job skipped or repeated, and offset=0 equals the plain answer).
 * -1 is a company the search names (D-500), 0..5 are rankJobTitleWithSynonyms's ranks, NULL means no match.
 * Built only from bound parameters and the shared term helpers, never from typed SQL text.
 */
export function searchRankSql(
  query: string,
  columns: { title: SQL; locations: SQL; companyName: SQL; companyId: SQL },
  ownCompanyIds: readonly number[] = [],
): SQL {
  const rawCompact = query.trim().toLowerCase().replace(/\s+/g, " ");
  // SEARCH-role-at-company (D-790): the connector "at" is a separator for the term reading; the raw phrase
  // above still ranks first when a title literally says it.
  const typedWords = tokenizeJobTitleWords(stripRoleAtConnector(query));
  // The ranking's canonical query folds compounds ("front end" → "frontend"); the term groups' first
  // alternative is that folded word, so the phrase reads "Frontend" and "Front End" alike.
  const canonicalWords = buildJobTitleTermGroups(query).map(group => group[0]).filter((word): word is string => Boolean(word));
  const normTitle = queryHasTechnicalSkill(query)
    ? sql`TRIM(REGEXP_REPLACE(${technicalSkillCanonicalTitle(columns.title)}, '[^[:alnum:]]+', ' '))`
    : sql`TRIM(REGEXP_REPLACE(LOWER(${columns.title}), '[^[:alnum:]]+', ' '))`;
  const phrase = phraseRegex(canonicalWords);
  const aliases = phraseAliasPhrases(typedWords).map(alias => phraseRegex(alias.split(" "))).filter((pattern): pattern is string => pattern !== null);
  const cases: SQL[] = [];
  if (ownCompanyIds.length > 0) {
    cases.push(sql`WHEN ${columns.companyId} IN (${sql.join(ownCompanyIds.map(id => sql`${id}`), sql`, `)}) THEN -1`);
  }
  if (phrase) {
    cases.push(sql`WHEN REGEXP_LIKE(${normTitle}, ${`^${phrase}$`}, 'i') THEN 0`);
    const starts = or(...[phrase, ...aliases].map(pattern => sql`REGEXP_LIKE(${normTitle}, ${`^${pattern}`}, 'i')`));
    if (starts) cases.push(sql`WHEN ${starts} THEN 1`);
    const contains = or(...[phrase, ...aliases].map(pattern => sql`REGEXP_LIKE(${normTitle}, ${pattern}, 'i')`));
    if (contains) cases.push(sql`WHEN ${contains} THEN 2`);
  } else if (rawCompact) {
    // A query with no readable word ("---"): the ranking compares the raw phrase.
    const raw = rawPhraseRegex(rawCompact);
    const titleCompact = sql`TRIM(REGEXP_REPLACE(LOWER(${columns.title}), '[[:space:]]+', ' '))`;
    cases.push(sql`WHEN REGEXP_LIKE(${titleCompact}, ${`^${raw}$`}, 'i') THEN 0`);
    cases.push(sql`WHEN REGEXP_LIKE(${titleCompact}, ${`^${raw}`}, 'i') THEN 1`);
    cases.push(sql`WHEN REGEXP_LIKE(${titleCompact}, ${raw}, 'i') THEN 2`);
  }
  for (const plan of buildJobTitleTermPlans(query)) {
    const planSql = termPlanRankSql(plan, normTitle, columns.companyName);
    if (planSql) cases.push(sql`WHEN ${planSql.matched} THEN ${planSql.rank}`);
  }
  const location = locationRankSql(canonicalWords.join(" "), canonicalWords, columns.locations);
  if (location) cases.push(sql`WHEN ${location} THEN 5`);
  if (cases.length === 0) return sql`NULL`;
  return sql`(CASE ${sql.join(cases, sql` `)} ELSE NULL END)`;
}

/**
 * The term predicate is new SQL on the path every search takes. If its statement fails where the plain reading
 * would not (a database that refuses the pattern), the failure is reported once with a closed reason and the
 * search answers with the plain reading instead of failing for everyone (D-499). A failure both readings share
 * (the database is down) still fails, with its own error.
 */
export async function withPlainFallback<T>(read: (withPatterns: boolean) => Promise<T>, hasTerms: boolean, report: (error: unknown) => void): Promise<T> {
  if (!hasTerms) return read(false);
  try {
    return await read(true);
  } catch (error) {
    if (isTransientCatalogError(error)) throw error;
    const result = await read(false);
    report(error);
    return result;
  }
}

/** The database's own error code (ER_...), read from the error or its cause; never its message, which can hold the search text. */
export function sqlErrorCode(error: unknown): string {
  for (const candidate of [error, error instanceof Error ? error.cause : undefined]) {
    const code = typeof candidate === "object" && candidate !== null && "code" in candidate ? candidate.code : undefined;
    if (typeof code === "string" && /^[A-Z0-9_]{1,64}$/.test(code)) return code;
  }
  return "unknown";
}

function reportTermsFallback(error: unknown): void {
  // No SQL, message or search text reaches the log (D-059): a closed reason and the database's error code only.
  const context = { route: "/api/search", failure: "title_terms", code: sqlErrorCode(error) };
  console.error("[Search] term patterns failed; answered with the plain reading", context);
  captureServerError(new Error("Search term patterns failed"), context);
}

/**
 * Candidate rows: verified sources only, listed companies only, open jobs only, bounded before ranking.
 * A row is a candidate when every typed term is in its title or its company's name, when a location holds the
 * whole phrase, or when it belongs to a company the search names: exactly the rows rankJobTitle keeps, so the
 * bound is never spent on rows the ranking drops ("pm" no longer fetches every "Development" title).
 *
 * Because the read is bounded, it is ordered the way the ranking orders it: a named company's own jobs, then
 * whole-phrase titles, then titles that say the terms, then place-only matches, newest first. Unordered, the
 * bound kept whichever company's rows the database happened to hold first, so "software engineer" answered
 * with one company's jobs.
 */
export async function searchCatalogJobRows(query: string, candidateLimit: number, location?: string, ownCompanyIds: readonly number[] = [], workMode?: "remote" | "hybrid" | "onsite" | "place", employmentType?: JobsResultsEmploymentType, level?: JobLevel): Promise<CatalogJobCandidateRow[]> {
  const db = await getDb();
  if (!db) throw new SearchRecoveryError("catalog_read");
  return withPlainFallback(
    withPatterns => readCatalogJobRows(db, query, candidateLimit, location, ownCompanyIds, withPatterns, workMode, employmentType, level),
    hasTitleTerms(query, location, workMode), reportTermsFallback);
}

/**
 * SEARCH-api-paging: one bounded page of the ranked search at `offset` and the full count of matching open
 * jobs. The page read is LIMIT/OFFSET in the same ranked order the plain search uses (searchRankSql), and
 * the count is one COUNT(*) over the same eligible snapshot; the plain search never calls this.
 */
export async function searchCatalogJobPage(query: string, limit: number, offset: number, location?: string, ownCompanyIds: readonly number[] = [], workMode?: "remote" | "hybrid" | "onsite" | "place", employmentType?: JobsResultsEmploymentType, level?: JobLevel): Promise<{ jobs: CatalogJobCandidateRow[]; total: number; localTotal?: number; updatedAt?: string }> {
  const db = await getDb();
  if (!db) throw new SearchRecoveryError("catalog_read");
  return withPlainFallback(
    withPatterns => readCatalogJobPage(db, query, limit, offset, location, ownCompanyIds, withPatterns, workMode, employmentType, level),
    hasTitleTerms(query, location, workMode), reportTermsFallback);
}

/** D-813: a Remote work-mode read with role words in a place uses the title-term predicate like a title search. */
function hasTitleTerms(query: string, location: string | undefined, workMode?: "remote" | "hybrid" | "onsite" | "place"): boolean {
  const titleRead = workMode === "remote" ? Boolean(location) && query.trim().length > 0 : workMode !== "place";
  return titleRead && (buildTitleFulltext(query).mode === "fulltext" || buildJobTitleTermGroups(query).length > 0);
}

/**
 * SEARCH-employer-diversity (D-1270): the ranked SQL order with the employer round-robin on top. The buckets
 * (place, own company) stay outer; within a bucket every employer's best row comes first, then every
 * employer's second best, and so on — the same order `interleaveEmployers` gives the JS ranking. The
 * relevance expression is the one `searchRankSql` builds, so the candidate read and the page read share it.
 */
function employerDiverseOrder(relevance: SQL[], buckets: SQL[]): SQL[] {
  const bucket = buckets.length ? sql.join(buckets, sql`, `) : sql`CASE WHEN 1 = 1 THEN 0 ELSE 1 END`;
  const relevanceSql = sql.join(relevance, sql`, `);
  return [
    ...buckets,
    sql`ROW_NUMBER() OVER (PARTITION BY ${bucket}, ${catalogJobs.companyId} ORDER BY ${relevanceSql})`,
    sql`ROW_NUMBER() OVER (PARTITION BY ${bucket} ORDER BY ${relevanceSql})`,
  ];
}

/** The title predicate and its candidate order for a text query (the fulltext read, or the plain LIKE read). */
async function buildTitleQueryMatch(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  query: string,
  own: SQL | undefined,
  ownCompanyIds: readonly number[],
  withPatterns: boolean,
): Promise<{ queryMatch: SQL; titleOrder: SQL[] }> {
  const pattern = likeSearchPattern(query);
  const fulltext = withPatterns ? buildTitleFulltext(query) : { mode: "like" as const };
  // SEARCH-api-paging repair: the bounded candidate read must take the same ranked order as the offset page
  // read (searchRankSql), so the plain answer and offset=0 are the same ordered first page and a caller
  // continuing from plain to offset=20 never misses or repeats a job. Unranked rows stay last.
  const rank = searchRankSql(query, {
    title: sql`${catalogJobs.title}`,
    locations: sql`${catalogJobs.locations}`,
    companyName: sql`${companiesTable.name}`,
    companyId: sql`${catalogJobs.companyId}`,
  }, ownCompanyIds);
  const relevance = [
    sql`${rank} IS NULL ASC`,
    rank,
    sql`(${catalogJobs.publishedAt} IS NULL) ASC`,
    desc(catalogJobs.publishedAt),
    desc(catalogJobs.id),
  ];
  // SEARCH-employer-diversity (D-1270): a named company's own jobs stay first as their own bucket, then the
  // rest is spread across employers so one employer cannot fill the candidate set or the page.
  const ownBucket = own ? sql`CASE WHEN ${own} THEN 0 ELSE 1 END` : undefined;
  const titleOrder = employerDiverseOrder(relevance, ownBucket ? [ownBucket] : []);
  if (fulltext.mode === "fulltext") {
    // JOBS-search-scale (section 4.4): the FULLTEXT index answers the title read; the bounded ranking still
    // runs in searchCatalogJobs. Short/stopword-only queries keep the LIKE reading below.
    const match = sql`MATCH(${catalogJobs.title}) AGAINST (${fulltext.booleanQuery} IN BOOLEAN MODE)`;
    const titleMatch: SQL = own ? (or(own, match) ?? match) : match;
    // A term the title does not say may be the company's own name: the directory table is small and the
    // matching company ids read through the existing companyId index. A place holding the whole phrase
    // (P0-title-search rank 5) counts only when the query names no job-title word.
    const companyTerms = titleTermsSql(query, sql`NULL`, sql`${companiesTable.name}`);
    const companyIds = companyTerms ? (await db.select({ id: companiesTable.id }).from(companiesTable)
      .where(and(eq(companiesTable.status, "listed"), companyTerms)).limit(200)).map(row => row.id) : [];
    const matches: SQL[] = [titleMatch];
    if (companyIds.length > 0) matches.push(inArray(catalogJobs.companyId, companyIds));
    // SEARCH-company-title-query (D-786): one group may be the company's name while the others match the title
    // ("openai engineer"). Company ids come from the small directory table, bounded like the read above; the title
    // REGEXP only checks the matched company's own rows.
    const mixedMatch = await mixedCompanyTermMatchSql(query, {
      title: sql`${catalogJobs.title}`,
      companyId: sql`${catalogJobs.companyId}`,
    }, async companyPatterns => {
      const companyTerm = and(...companyPatterns.map(pattern => sql`REGEXP_LIKE(${companiesTable.name}, ${pattern}, 'i')`));
      if (!companyTerm) return [];
      return (await db.select({ id: companiesTable.id }).from(companiesTable)
        .where(and(eq(companiesTable.status, "listed"), companyTerm)).limit(200)).map(row => row.id);
    });
    if (mixedMatch) matches.push(mixedMatch);
    if (!queryHasJobTitleWords(query)) matches.push(like(catalogJobs.locations, pattern));
    const queryMatch: SQL = matches.length === 1 ? titleMatch : (or(...matches) ?? titleMatch);
    return { queryMatch, titleOrder };
  }
  const terms = withPatterns ? titleTermsSql(query, sql`${catalogJobs.title}`, sql`${companiesTable.name}`) : undefined;
  // The plain reading (P0-title-search): the whole phrase, or every word group, anywhere in the title.
  const termGroups = buildJobTitleTermGroups(query);
  const collapsedGroups = buildPhraseCollapsedGroups(query);
  const groupSql = (groups: string[][]) =>
    and(...groups.map(group => or(...group.map(term => like(catalogJobs.title, likeSearchPattern(term))))));
  const titleWordsMatch = termGroups.length > 0
    ? (collapsedGroups ? or(groupSql(termGroups), groupSql(collapsedGroups)) : groupSql(termGroups))
    : undefined;
  const queryMatch: SQL = terms
    ? (or(own, terms, like(catalogJobs.locations, pattern)) ?? like(catalogJobs.locations, pattern))
    : (or(own, like(catalogJobs.title, pattern), titleWordsMatch, like(catalogJobs.locations, pattern)) ?? like(catalogJobs.locations, pattern));
  return { queryMatch, titleOrder };
}

async function catalogJobQueryParts(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, query: string, location: string | undefined, ownCompanyIds: readonly number[], withPatterns: boolean, workMode?: "remote" | "hybrid" | "onsite" | "place", employmentType?: JobsResultsEmploymentType, level?: JobLevel) {
  const own = ownCompanyIds.length > 0 ? inArray(catalogJobs.companyId, [...ownCompanyIds]) : undefined;
  const eligibilityBase: SQL = level === undefined
    ? sql`${isNull(catalogJobs.closedAt)} AND ${eq(companyJobSources.status, "verified")} AND ${eq(companiesTable.status, "listed")}`
    : sql`${isNull(catalogJobs.closedAt)} AND ${eq(companyJobSources.status, "verified")} AND ${eq(companiesTable.status, "listed")} AND ${eq(catalogJobs.level, level)}`;
  const columns = {
    id: catalogJobs.id,
    companyId: catalogJobs.companyId,
    companySlug: companiesTable.slug,
    companyName: companiesTable.name,
    title: catalogJobs.title,
    locations: catalogJobs.locations,
    applyUrl: catalogJobs.applyUrl,
    publishedAt: catalogJobs.publishedAt,
    level: catalogJobs.level,
    closedAt: catalogJobs.closedAt,
    workMode: catalogJobs.workMode,
    // D-755/D-452 (8): the newest source fetch time across every matching row, read in the same statement.
    updatedAt: sql<string | Date | null>`MAX(${companyJobSources.lastFetchedAt}) OVER ()`,
  };
  const rowsFrom = () => db
    .select(columns)
    .from(catalogJobs)
    .innerJoin(companiesTable, eq(companiesTable.id, catalogJobs.companyId))
    .innerJoin(companyJobSources, and(eq(companyJobSources.id, catalogJobs.sourceId), eq(companyJobSources.companyId, catalogJobs.companyId)));
  const placeFilterFor = async (match: SQL): Promise<SQL | undefined> => {
    if (!location) return undefined;
    const placeValues = await db.selectDistinct({ locations: catalogJobs.locations, workMode: catalogJobs.workMode })
      .from(catalogJobs).innerJoin(companiesTable, eq(companiesTable.id, catalogJobs.companyId))
      .innerJoin(companyJobSources, and(eq(companyJobSources.id, catalogJobs.sourceId), eq(companyJobSources.companyId, catalogJobs.companyId)))
      .where(and(eligibilityBase, match));
    const safePlaceValues = placeValues.filter(value => catalogLocationsSchema.safeParse(value.locations).success && typeof value.workMode === "string");
    return jobPlaceFilter(location, safePlaceValues, { locations: catalogJobs.locations, workMode: catalogJobs.workMode });
  };
  const newestFirst = [sql`${catalogJobs.publishedAt} IS NULL ASC`, desc(catalogJobs.publishedAt), desc(catalogJobs.id)];
  // D-812: an employment-type read has no title predicate and keeps the place filter for ranking/counting;
  // the list is newest first.
  if (employmentType) {
    const queryMatch = eq(catalogJobs.employmentType, employmentType);
    const placeFilter = await placeFilterFor(queryMatch);
    return { eligibilityBase, queryMatch, placeFilter, order: newestFirst, rowsFrom, remote: false, employment: true };
  }
  // D-777/D-811/D-813: a work-mode read has no title predicate unless role words were typed; the list is
  // newest first. A Remote read with a place (D-813) applies the place filter and the title predicate beside
  // the remote predicate; a Hybrid or On-site read keeps the location filter when a place was given
  // ("hybrid jobs in india", D-811).
  if (workMode === "remote" || workMode === "hybrid" || workMode === "onsite") {
    const modeMatch = eq(catalogJobs.workMode, workMode);
    const placeFilter = workMode === "remote" && !location ? undefined : await placeFilterFor(modeMatch);
    if (!query.trim()) {
      return { eligibilityBase, queryMatch: modeMatch, placeFilter, order: newestFirst, rowsFrom, remote: true };
    }
    if (workMode === "remote") {
      const { queryMatch: titleMatch } = await buildTitleQueryMatch(db, query, own, ownCompanyIds, withPatterns);
      return { eligibilityBase, queryMatch: and(modeMatch, titleMatch) ?? modeMatch, placeFilter, order: newestFirst, rowsFrom, remote: true };
    }
    return { eligibilityBase, queryMatch: modeMatch, placeFilter, order: newestFirst, rowsFrom, remote: true };
  }
  // D-795: a place-only read has no title predicate and keeps the location filter; the list is newest first.
  if (workMode === "place") {
    const queryMatch: SQL = sql`1 = 1`;
    const placeFilter = await placeFilterFor(queryMatch);
    return { eligibilityBase, queryMatch, placeFilter, order: newestFirst, rowsFrom, remote: true };
  }
  // SEARCH-bare-career-stage-query (D-1018): a bare career-stage phrase has no title predicate; the level
  // filter is in eligibilityBase, the list is newest first, and the place filter ranks/counts when a place is given.
  if (level !== undefined && !query.trim()) {
    const queryMatch: SQL = sql`1 = 1`;
    const placeFilter = await placeFilterFor(queryMatch);
    return { eligibilityBase, queryMatch, placeFilter, order: newestFirst, rowsFrom, remote: false, employment: true };
  }
  const { queryMatch, titleOrder } = await buildTitleQueryMatch(db, query, own, ownCompanyIds, withPatterns);
  const placeFilter = await placeFilterFor(queryMatch);
  return { eligibilityBase, queryMatch, placeFilter, order: titleOrder, rowsFrom, remote: false };
}

async function readCatalogJobRows(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, query: string, candidateLimit: number, location: string | undefined, ownCompanyIds: readonly number[], withPatterns: boolean, workMode?: "remote" | "hybrid" | "onsite" | "place", employmentType?: JobsResultsEmploymentType, level?: JobLevel): Promise<CatalogJobCandidateRow[]> {
  const parts = await catalogJobQueryParts(db, query, location, ownCompanyIds, withPatterns, workMode, employmentType, level);
  const limit = Math.min(Math.max(candidateLimit, 1), 200);
  return parts.rowsFrom().where(and(...[parts.eligibilityBase, parts.queryMatch, ...(parts.placeFilter ? [parts.placeFilter] : [])])).orderBy(...parts.order).limit(limit);
}

async function readCatalogJobPage(db: NonNullable<Awaited<ReturnType<typeof getDb>>>, query: string, limit: number, offset: number, location: string | undefined, ownCompanyIds: readonly number[], withPatterns: boolean, workMode?: "remote" | "hybrid" | "onsite" | "place", employmentType?: JobsResultsEmploymentType, level?: JobLevel): Promise<{ jobs: CatalogJobCandidateRow[]; total: number; localTotal?: number; updatedAt?: string }> {
  const parts = await catalogJobQueryParts(db, query, location, ownCompanyIds, withPatterns, workMode, employmentType, level);
  const remote = parts.remote === true;
  const employment = parts.employment === true;
  const rank: SQL = remote || employment ? sql`NULL` : searchRankSql(query, {
    title: sql`${catalogJobs.title}`,
    locations: sql`${catalogJobs.locations}`,
    companyName: sql`${companiesTable.name}`,
    companyId: sql`${catalogJobs.companyId}`,
  }, ownCompanyIds);
  const where: SQL = remote
    ? (and(parts.eligibilityBase, parts.queryMatch, ...(parts.placeFilter ? [parts.placeFilter] : [])) ?? sql`FALSE`)
    : employment
      ? (and(parts.eligibilityBase, parts.queryMatch) ?? sql`FALSE`)
      : (and(parts.eligibilityBase, parts.queryMatch, sql`${rank} IS NOT NULL`) ?? sql`FALSE`);
  // SEARCH-employer-diversity (D-1270): the title page read takes the same ranked, employer-spread order as
  // the candidate read, with the place bucket outer (jobs in the chosen place first) and a named company's
  // own jobs next, so offset=0 equals the plain answer and every matching job appears once across pages.
  const placeBucket = parts.placeFilter ? sql`CASE WHEN ${parts.placeFilter} THEN 0 ELSE 1 END` : undefined;
  const ownBucket = ownCompanyIds.length > 0
    ? sql`CASE WHEN ${inArray(catalogJobs.companyId, [...ownCompanyIds])} THEN 0 ELSE 1 END`
    : undefined;
  const buckets = [placeBucket, ownBucket].filter((bucket): bucket is SQL => bucket !== undefined);
  const relevance = [
    sql`${rank} IS NULL ASC`,
    rank,
    sql`(${catalogJobs.publishedAt} IS NULL) ASC`,
    desc(catalogJobs.publishedAt),
    desc(catalogJobs.id),
  ];
  const order = remote ? parts.order : employment ? [
    ...(parts.placeFilter ? [sql`CASE WHEN ${parts.placeFilter} THEN 0 ELSE 1 END`] : []),
    ...parts.order,
  ] : employerDiverseOrder(relevance, buckets);
  const boundedLimit = Math.min(Math.max(Math.trunc(limit), 1), SEARCH_JOB_LIMIT);
  const boundedOffset = Math.max(0, Math.min(Math.trunc(offset), SEARCH_MAX_OFFSET));
  const countColumns = {
    total: sql<number>`COUNT(*)`,
    // D-755/D-452 (8): the newest source fetch time across every matching row, even when this page is empty.
    updatedAt: sql<string | Date | null>`MAX(${companyJobSources.lastFetchedAt})`,
    ...(parts.placeFilter ? { localTotal: sql<number>`COUNT(CASE WHEN ${parts.placeFilter} THEN 1 END)` } : {}),
  };
  const [jobs, totals] = await Promise.all([
    parts.rowsFrom().where(where).orderBy(...order).limit(boundedLimit).offset(boundedOffset),
    db.select(countColumns)
      .from(catalogJobs)
      .innerJoin(companiesTable, eq(companiesTable.id, catalogJobs.companyId))
      .innerJoin(companyJobSources, and(eq(companyJobSources.id, catalogJobs.sourceId), eq(companyJobSources.companyId, catalogJobs.companyId)))
      .where(where),
  ]);
  const row = totals[0];
  const total = Number(row?.total ?? 0);
  const localTotal = row && "localTotal" in row ? Number(row.localTotal) : undefined;
  const updatedAt = catalogUpdatedAt(row && "updatedAt" in row ? row.updatedAt : undefined);
  return {
    jobs,
    total: Number.isSafeInteger(total) && total >= 0 ? total : 0,
    ...(localTotal !== undefined && Number.isSafeInteger(localTotal) && localTotal >= 0 ? { localTotal } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

async function findCatalogJobByApplyUrl(canonicalUrl: string): Promise<CatalogJobRow | undefined> {
  const db = await getDb();
  if (!db) throw new SearchRecoveryError("catalog_read");
  const forms = applyUrlQueryForms(canonicalUrl);
  const rows = await readCatalogWithRetry(() => db
    .select({
      id: catalogJobs.id,
      companyId: catalogJobs.companyId,
      companySlug: companiesTable.slug,
      companyName: companiesTable.name,
      title: catalogJobs.title,
      locations: catalogJobs.locations,
      applyUrl: catalogJobs.applyUrl,
      publishedAt: catalogJobs.publishedAt,
      level: catalogJobs.level,
      closedAt: catalogJobs.closedAt,
      workMode: catalogJobs.workMode,
      updatedAt: companyJobSources.lastFetchedAt,
    })
    .from(catalogJobs)
    .innerJoin(companiesTable, eq(companiesTable.id, catalogJobs.companyId))
    .innerJoin(companyJobSources, and(eq(companyJobSources.id, catalogJobs.sourceId), eq(companyJobSources.companyId, catalogJobs.companyId)))
    .where(and(
      isNull(catalogJobs.closedAt), eq(companyJobSources.status, "verified"), eq(companiesTable.status, "listed"),
      inArray(catalogJobs.applyUrl, forms),
    ))
    .orderBy(desc(catalogJobs.publishedAt), desc(catalogJobs.id))
    .limit(APPLY_URL_VARIANTS));
  const valid = createCatalogRowValidator().validate(rows);
  const counterpart = jobApplyUrlCounterpart(canonicalUrl);
  // The row holding the exact pasted link wins; the same job's other page (posting or form) answers otherwise.
  return valid.find(row => canonicalJobApplyUrl(row.applyUrl) === canonicalUrl)
    ?? (counterpart ? valid.find(row => canonicalJobApplyUrl(row.applyUrl) === counterpart) : undefined);
}

/**
 * One permitted job page (or a company's own page): robots.txt first, one request through the shared career
 * reader, then its JobPosting. A forbidden host is refused before any request (JOBS-url-any).
 */
async function readJobPostingFromPage(requestedUrl: string): Promise<JobPostingRead | undefined> {
  try {
    const parsed = new URL(requestedUrl);
    if (isForbiddenJobLinkHost(parsed.hostname)) return undefined;
    const page = await permittedCareerRead(careerIo, requestedUrl, "text");
    if (!page.ok || !("text" in page)) return undefined;
    const finalUrl = "finalUrl" in page && typeof page.finalUrl === "string" ? page.finalUrl : requestedUrl;
    const board = parseCareerPage(page.text, finalUrl, Date.now());
    if (board.jobs.length === 0) return undefined;
    const canonical = canonicalJobApplyUrl(requestedUrl);
    const finalCanonical = canonicalJobApplyUrl(finalUrl);
    const matched = board.jobs.filter(job => {
      const apply = canonicalJobApplyUrl(job.applyUrl);
      return apply !== null && (apply === canonical || apply === finalCanonical);
    });
    const job = matched.length === 1 ? matched[0] : board.jobs.length === 1 ? board.jobs[0] : undefined;
    if (!job) return undefined;
    const website = board.website ? directEmployerDomainFromTargetUrl(board.website) : undefined;
    const companyDomain = website ?? directEmployerDomainFromTargetUrl(finalUrl);
    return {
      job,
      ...(board.name ? { companyName: board.name } : {}),
      ...(companyDomain ? { companyDomain } : {}),
      canonicalUrl: canonicalJobApplyUrl(job.applyUrl) ?? canonical ?? finalUrl,
    };
  } catch {
    return undefined;
  }
}

/** Queue the permitted board as a durable candidate for jobs-index admission; no host is read here. */
async function queueJobBoardForIndex(boardUrl: string): Promise<void> {
  try {
    const { boardCandidateFromUrl } = await import("../shared/boardDiscovery");
    const candidate = boardCandidateFromUrl(boardUrl);
    if (!candidate) return;
    const { createBoardDiscoveryStore } = await import("./boardDiscoveryStore");
    // A seeker's own link is queued now; the monthly discovery harvest and proof keep their own switch.
    await createBoardDiscoveryStore({ enabled: () => true }).enqueueBatch({
      source: candidate.source,
      now: new Date().toISOString(),
      candidates: [candidate],
    });
  } catch { /* queueing is best effort; the search answer never fails on it */ }
}

/** Production wiring: the same sources the existing directory, discovery, preview and catalog surfaces read. */
export function createUniversalSearchDeps(resolveEmployerDomainFromTargetUrl: (url: string) => Promise<string | undefined>): UniversalSearchDeps {
  return {
    loadDirectory: loadDirectorySnapshot,
    discover: (query, clientKey) => discoverCompanies(query, { clientKey }),
    preview: url => previewJobLink(url, resolveEmployerDomainFromTargetUrl),
    searchJobs: searchCatalogJobRows,
    searchJobsPage: searchCatalogJobPage,
    catalogEnabled: () => JOB_CATALOG_ENABLED,
    findCatalogJobByUrl: findCatalogJobByApplyUrl,
    findCatalogJobByBoard: createJobLinkCatalogJobLookup(),
    findCatalogJobById: createJobLinkCatalogJobByIdLookup(),
    readJobPosting: readJobPostingFromPage,
    queueJobBoard: queueJobBoardForIndex,
  };
}

export function createUniversalSearch(resolveEmployerDomainFromTargetUrl: (url: string) => Promise<string | undefined>) {
  const deps = createUniversalSearchDeps(resolveEmployerDomainFromTargetUrl);
  return (query: string, clientKey?: string, location?: string, locationDetails?: boolean, correctTypos?: boolean, locationDefault?: boolean, offset?: number, exact?: boolean) => runUniversalSearch(query, deps, clientKey, location, locationDetails, correctTypos, locationDefault, offset, exact);
}
