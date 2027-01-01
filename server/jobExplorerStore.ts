// Read-only catalog projection. No provider, refresh, saved-role or billing path; D-979 uses the cached
// company-discovery lookup only to keep a whole company name ("goldman sachs") unsplit.
import { createHash } from "node:crypto";
import { and, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { canonicalPeople, companyDomains, profiles, users } from "../drizzle/schema";
import {
  JOBS_RESULTS_EMPLOYMENT_TYPES, JOBS_RESULTS_MAX_OFFSET, JOBS_RESULTS_PAGE_SIZE, JOBS_RESULTS_POSTED,
  jobsResultsJobSchema, jobsResultsPostedSalarySchema, jobsResultsQuerySchema, jobsResultsResponseSchema,
  jobsResultsSalaryPeriodSchema, companyFirstRemoteQuery, isBareJobSearchQuery, isBareRemotePhrase, isBareWorkModePhrase, inPlaceRemoteQuery, leadingPlaceCandidate, placeFirstRemoteQuery, placeFirstWorkModeQuery, placeOnlyJobQuery, remoteInPlace, roleRemotePlaceQuery, splitCareerStageQuery, splitEmploymentTypeQuery, splitLeadingRemote, splitLeadingRemoteQuery, splitWorkModePhrase, stripJobSearchWord,
  type JobsResultsEmploymentType, type JobsResultsFacets, type JobsResultsJob, type JobsResultsQuery, type JobsResultsResponse,
} from "../shared/jobsResults";
import { buildJobTitleTermGroups, buildJobTitleTermPlans, buildPhraseCollapsedGroups, correctedRoleTypoQuery, correctedRoleWord, JOB_TITLE_VOCABULARY, jobTitleTermPattern, queryHasJobTitleWords, queryHasTechnicalSkill, stripRoleAtConnector, technicalSkillLikeSpellings, tokenizeJobTitleWords, type JobTitleTermGroup } from "../shared/jobTitleTerms";
import { JOB_CATALOG_MAX_LOCATIONS, type JobLevel } from "../shared/jobCatalog";
import { COMPANY_NAME_ALIASES } from "../shared/companyNameAliases";
import { buildCompanyTypoIndex } from "../shared/companyTypos";
import { buildTitleFallbackTerms, buildTitleFulltext } from "./jobTitleFulltext";
import { correctedMixedCompanyQuery, correctedRoleQuery, hasLeadingCompanySearchPhrase, inCompanyAtQuery, mixedQueryWords, namesDiscoveredCompany, normalizeCompanyName, stripCompanySearchWord } from "./companySearch";
import { discoverCompanies } from "./companyDiscovery";
import { computePresentCompanyIds } from "./companyDirectory";
import { getDb, likeSearchPattern } from "./db";
import { jobPlaceFacets } from "./jobPlaceFacets";
import { jobPlaceFilter } from "./jobPlaceFilter";
import { loadJobPlaceResolver, type JobPlaceResolver } from "./jobPlaces";
import { barePlaceQuery, companyNameSplitCandidate, correctedSplitWord, isKnownPlaceName, isPlaceAliasOnly, splitLeadingLocation, splitTrailingLocation } from "./locationSearch";
import { foldLocation } from "../shared/jobLocation";

export class JobExplorerUnavailableError extends Error {
  constructor() { super("Job search is unavailable right now"); this.name = "JobExplorerUnavailableError"; }
}

/** The adapter supplies raw mysql2 tuples; Zod validates every row before use. */
export interface JobExplorerSnapshot {
  execute(statement: SQL): Promise<object>;
  presentCompanyIds(companyIds: readonly number[]): Promise<ReadonlySet<number>>;
  /** Every company with the existing present referrer-presence verdict (JOBS-filters-more), read in this snapshot. */
  presentCompanyIdsAll(): Promise<ReadonlySet<number>>;
  /**
   * JOBS-results-round-trips (31 Dec 2026): the five aggregate result sets from one statement, when the
   * snapshot can run it. createJobExplorerStore always defines it on the snapshot it builds, so the store
   * path - production and every test that goes through the store - always takes the combined statement; the
   * five separate reads remain only for a caller that builds a JobExplorerSnapshot itself. A search pays one
   * hop for its aggregates instead of five on a 96ms link.
   */
  executeAggregates?(statement: SQL): Promise<AggregateSets>;
}
/** The five aggregate result sets `readJobResults` parses: total and scalar facets, the three grouped facets, and the facet union. */
export interface AggregateSets {
  summary: object;
  locations: object;
  companies: object;
  industries: object;
  facetUnion: object;
}
export interface JobExplorerDatabase {
  readSnapshot<T>(read: (snapshot: JobExplorerSnapshot) => Promise<T>): Promise<T>;
}
/** One sitemap read covers 10,000 job ids. */
export const JOB_SITEMAP_PAGE_SIZE = 10_000;
/** The sitemap protocol's per-file limit (JOBS-sitemap-split, D-60000): one child file holds at most 50,000 URLs. */
export const JOB_SITEMAP_MAX_URLS = 50_000;

export interface JobSitemapPage {
  total: number;
  jobs: Array<{ id: number; lastmod: string | null }>;
}

/** JOBS-sitemap-latency: one bounded read of a child slice with titles joined in the same query. */
export interface JobSitemapSlice {
  total: number;
  jobs: Array<{ id: number; title: string | null; lastmod: string | null }>;
}

export interface JobExplorerStore {
  results(query: JobsResultsQuery): Promise<JobsResultsResponse>;
  /** One eligible open job by id, or null when it is closed, unlisted or unverified. */
  job(id: number): Promise<JobsResultsJob | null>;
  /** A slice of every eligible open job id, newest first, for the sitemap. */
  sitemapPage(page: number): Promise<JobSitemapPage>;
  /** JOBS-sitemap-latency: total and one bounded slice (offset/limit) with the title, newest first. */
  sitemapSlice?(offset: number, limit: number): Promise<JobSitemapSlice>;
}
export interface JobExplorerStoreOptions {
  database?: () => Promise<JobExplorerDatabase | null>;
  now?: () => Date;
  /** The place resolver behind the location filter and its facet (bundled gazetteer by default). */
  places?: () => Promise<JobPlaceResolver>;
  /** D-979: the company-discovery lookup that keeps a whole company name ("goldman sachs") unsplit. */
  discover?: (query: string) => Promise<{ companies: readonly { name: string }[] }>;
}
// REPEATABLE READ establishes one snapshot at the first SELECT below. Avoid combining
// WITH CONSISTENT SNAPSHOT with READ ONLY: this Drizzle version omits MySQL's comma.
export const JOB_EXPLORER_SNAPSHOT_CONFIG = {
  isolationLevel: "repeatable read", accessMode: "read only",
} as const;
/**
 * JOBS-search-scale (section 4.4): the full-catalog facets cannot meet the 400 ms p95 target on
 * 1M rows, so a normalized query's total and facets are cached for 60 s. The job page and the
 * presence verdict are always read fresh; only the aggregates are reused.
 */
export const JOB_EXPLORER_FACET_CACHE_TTL_MS = 60_000;
export const JOB_EXPLORER_FACET_CACHE_MAX = 500;
/**
 * JOBS-cache-instrument (31 Dec 2026): a switch for one line per results read, off unless JOBS_CACHE_LOG is
 * "1"/"true" in the container's environment. Off by default because every search would print, and search is
 * the traffic. Read per call, not at module load, so flipping the Worker var and restarting the container is
 * enough - no code change and no deploy of this file.
 */
function facetCacheLoggingOn(): boolean {
  const value = process.env.JOBS_CACHE_LOG;
  return value === "1" || value === "true";
}
/**
 * The three states a read can be in, which are three different bugs when they are wrong: `miss_absent` means the
 * key was never written, `miss_stale` means it was written and has aged past the TTL, `hit` means the cache
 * answered. pid and uptime are on the line on purpose: the same key missing twice inside one process is a cache
 * bug, and missing across two processes is a process-lifetime one, and the line has to say which by itself.
 */
function logFacetCacheRead(state: "hit" | "miss_stale" | "miss_absent", key: string, sizeBefore: number, size: number, ageMs: number | null): void {
  if (!facetCacheLoggingOn()) return;
  const line = {
    state,
    // JOBS-cache-log-key-privacy (D-160000000000): a short stable fingerprint of the full cache key, so the same
    // query still matches across reads without writing any search word, location or company filter to the logs.
    key: createHash("sha256").update(key, "utf8").digest("hex").slice(0, 12),
    // sizeBefore is the map as this read found it, size as this read leaves it. Both, because the map is
    // shared: with awaits between the lookup and the write another request can insert the same key, and a
    // miss_absent that reports size 1 would otherwise read as "two Maps in play" when it was one request
    // overtaking another. sizeBefore 0 with size 1 is one process writing; sizeBefore 1 with state
    // miss_absent is the same key written by someone else between the two reads.
    sizeBefore,
    size,
    ageMs,
    ttlMs: JOB_EXPLORER_FACET_CACHE_TTL_MS,
    pid: process.pid,
    uptimeMs: Math.round(process.uptime() * 1000),
  };
  // One structured line, a fingerprint in place of the cache key (it carries no query words, location or
  // company filter), and nothing per row.
  console.log(`[jobs-cache] ${JSON.stringify(line)}`);
}

type CachedFacets = { at: number; total: number; locationTotal?: number; updatedAt?: string; facets: JobsResultsFacets; locationFilter: SQL | undefined; locationFirstFilter?: SQL; presentIds?: ReadonlySet<number>; resolvedQ: string };

/** Cache key: every filter that changes the aggregates, with the company set order-normalized. */
function facetCacheKey(query: JobsResultsQuery): string {
  return JSON.stringify([
    query.q, query.location ?? null, query.loc ?? null, [...(query.company ?? [])].sort(), query.workMode ?? null,
    query.level ?? null, query.function ?? null, query.posted ?? null,
    query.employmentType ?? null, query.postedSalary ?? null, query.referrer ?? null, query.industry ?? null,
  ]);
}

type Dimension = keyof JobsResultsFacets;
/**
 * PERF-jobs-results-latency (D-589): the cold result read used to issue twelve aggregate statements
 * (total + ten facets) that each repeated the same join and predicate scan. Now:
 *  - `summary` is ONE scan for the total and every scalar facet whose own filter is not set
 *    (posted windows, posted salary, referrer presence, work modes, employment types);
 *  - `locations`, `companies` and `industries` keep their own grouped statement for exact ordering
 *    and long location text;
 *  - `facetUnion` is ONE UNION ALL statement for levels, functions and every scalar facet whose own
 *    filter IS set, so each facet still ignores only its own filter.
 * Counts use COUNT(*): both joins are 1:1 on primary keys (`companies.id`, `companyJobSources.id`),
 * so each eligible catalogJobs row contributes exactly once, the same as COUNT(DISTINCT j.id).
 */
export interface JobExplorerQueries {
  summary: SQL;
  locations: SQL;
  companies: SQL;
  industries: SQL;
  facetUnion: SQL;
  page: SQL;
}
const WORK_MODES = ["onsite", "hybrid", "remote", "unknown"] as const;
const sqlString = (value: string) => sql.raw(`'${value.replace(/'/g, "''")}'`);

const source = sql`FROM catalogJobs j
  INNER JOIN companies c ON c.id = j.companyId
  INNER JOIN companyJobSources s ON s.id = j.sourceId AND s.companyId = j.companyId`;
const cutoff = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);
const recent = (now: Date, days: number) => sql`j.publishedAt IS NOT NULL AND j.publishedAt >= ${cutoff(now, days)} AND j.publishedAt <= ${now}`;

/** D-500 follow-up (D-611): a query that names a company matches its own jobs and ranks them first. */
function companyNameSearchSql(rawQuery: string): SQL | undefined {
  const trimmed = rawQuery.trim();
  if (!trimmed) return undefined;
  if (!queryHasJobTitleWords(trimmed)) {
    const normalized = trimmed.toLowerCase();
    if (normalized.length < 3) return sql`LOWER(TRIM(c.name)) = ${normalized}`;
    return sql`LOWER(c.name) LIKE ${likeSearchPattern(normalized).slice(1)}`;
  }
  // Mixed query ("stripe frontend engineer"): the non-role words may be the company's own name.
  // SEARCH-tech-skill-queries (D-775): a skill word ("C++", ".NET") is a title word, never a company word.
  // SEARCH-role-at-company (D-790): the connector "at" in "engineer at stripe" is a separator, not a company word.
  const companyWords = tokenizeJobTitleWords(stripRoleAtConnector(trimmed)).filter(word => word && !JOB_TITLE_VOCABULARY.has(word));
  if (companyWords.length === 0) return undefined;
  return sql.join(companyWords.map(word => sql`LOWER(c.name) LIKE ${`%${likeSearchPattern(word).slice(1, -1)}%`}`), sql` AND `);
}

/** One term plan reading as SQL: every group is in the title (reviewed synonym patterns, word boundaries) or the company name (whole words). */
function titleTermPlansSql(plans: readonly (readonly JobTitleTermGroup[])[], title: SQL, companyName: SQL): SQL | undefined {
  const sqlAlnum = "[:alnum:]";
  const patternsOf = (texts: readonly string[], whole: boolean) =>
    Array.from(new Set(texts.map(text => jobTitleTermPattern(text, sqlAlnum, whole)).filter((pattern): pattern is string => pattern !== null)));
  const rendered = plans.map(plan => sql`(${sql.join(plan.map(group => {
    const inTitle = patternsOf(group.alternatives, false).map(pattern => sql`REGEXP_LIKE(${title}, ${pattern}, 'i')`);
    const inCompany = patternsOf(group.typed, true).map(pattern => sql`REGEXP_LIKE(${companyName}, ${pattern}, 'i')`);
    return sql`(${sql.join([...inTitle, ...(inCompany.length > 0 ? [sql`(${sql.join(inCompany, sql` AND `)})`] : [])], sql` OR `)})`;
  }), sql` AND `)})`);
  return rendered.length > 0 ? sql`(${sql.join(rendered, sql` OR `)})` : undefined;
}

/** The shared D-500 term reading as SQL for a mixed company+title query; every term is in the title or company name. */
function mixedTitleTermsSql(rawQuery: string, title: SQL, companyName: SQL): SQL | undefined {
  return titleTermPlansSql(buildJobTitleTermPlans(rawQuery), title, companyName);
}

function titleExpandedGroupsSql(rawQuery: string): SQL | undefined {
  if (/[%_'\\;]/.test(rawQuery) || /--/.test(rawQuery)) return undefined;
  const groups = buildJobTitleTermGroups(rawQuery);
  const needsExpansion = queryHasTechnicalSkill(rawQuery) || groups.length > 1 || (groups.length === 1 && (groups[0]!.length > 1 || groups[0]![0] !== rawQuery.trim().toLowerCase()));
  if (!needsExpansion) return undefined;
  // SEARCH-tech-skill-queries (D-775): a technical skill expands to its reviewed raw spellings (bounded,
  // title-only LIKE through likeSearchPattern); every other term is its own pattern as before.
  const spellingsOf = (group: readonly string[]) => Array.from(new Set(group.flatMap(term => [...technicalSkillLikeSpellings(term)])));
  const renderGroups = (gList: string[][]) => sql`(${sql.join(
    gList.map(group => sql`(${sql.join(spellingsOf(group).map(term => sql`j.title LIKE ${likeSearchPattern(term)}`), sql` OR `)})`),
    sql` AND `,
  )})`;
  const everyWordInTitle = renderGroups(groups);
  const collapsed = buildPhraseCollapsedGroups(rawQuery);
  return collapsed ? sql`(${everyWordInTitle} OR ${renderGroups(collapsed)})` : everyWordInTitle;
}

function titleSearchPredicate(rawQuery: string): SQL {
  // SEARCH-tech-skill-queries (D-775): a skill query matches only the real skill titles, never the broad
  // snippet/company/location LIKE or the full-text tokenizer's dropped "c" or "net*" reading.
  if (queryHasTechnicalSkill(rawQuery)) {
    const skillExpanded = titleExpandedGroupsSql(rawQuery);
    if (skillExpanded) return skillExpanded;
  }
  // JOBS-search-scale (section 4.4): MATCH ... AGAINST in boolean mode over the P0-title-search terms and
  // synonyms on the FULLTEXT index; LIKE is the fallback only for the queries the minimum word length drops.
  const fulltext = buildTitleFulltext(rawQuery);
  if (fulltext.mode === "fulltext") {
    return sql`MATCH(j.title) AGAINST (${fulltext.booleanQuery} IN BOOLEAN MODE)`;
  }
  // JOBS-short-role-word-substring (D-961): a short or stopword query reads the reviewed terms as whole
  // words with their synonyms (the one search box's titleTermsSql reading), never as the raw substring LIKE
  // over title, snippet, company and locations that matched "hr" inside "through" and "it" inside "with".
  const terms = titleTermPlansSql(buildTitleFallbackTerms(rawQuery), sql`j.title`, sql`c.name`);
  if (terms) return terms;
  const pattern = likeSearchPattern(rawQuery);
  return sql`(j.title LIKE ${pattern} OR j.snippet LIKE ${pattern} OR c.name LIKE ${pattern} OR j.locations LIKE ${pattern})`;
}

/** SEARCH-employer-diversity (D-1270): the share of a page one employer may hold — 20% (10 of 50, 4 of 20). */
export const SEARCH_EMPLOYER_PAGE_CAP = 0.2;

/**
 * SEARCH-employer-diversity (D-1270): spread a ranked list across employers so one employer cannot fill a page.
 * The input is already in its relevance order; each employer keeps that order, and the output takes every
 * employer's best job first (employers ordered by their best job), then every employer's second best, and so on.
 * Deterministic and stable, so SQL LIMIT/OFFSET paging over the same order returns every row exactly once.
 */
export function interleaveEmployers<T extends { companyId: number }>(rows: readonly T[]): T[] {
  const byEmployer = new Map<number, T[]>();
  for (const row of rows) {
    const list = byEmployer.get(row.companyId);
    if (list) list.push(row);
    else byEmployer.set(row.companyId, [row]);
  }
  const employers = Array.from(byEmployer.values());
  const out: T[] = [];
  for (let rank = 0; out.length < rows.length; rank += 1) {
    for (const list of employers) {
      const row = list[rank];
      if (row !== undefined) out.push(row);
    }
  }
  return out;
}

/** The relevance order for a relevant sort, without the location-first and company-first buckets. */
function relevantOrder(trimmed: string): SQL {
  const newestOrder = sql`j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC`;
  const pattern = likeSearchPattern(trimmed);
  const prefixPattern = `${pattern.slice(1)}`;
  const fulltext = buildTitleFulltext(trimmed);
  if (fulltext.mode === "fulltext") {
    // Relevance ranking, with phrase matches first (JOBS-search-scale section 4.4).
    const phraseClause = fulltext.phraseQuery
      ? sql`, MATCH(j.title) AGAINST (${fulltext.phraseQuery} IN BOOLEAN MODE) DESC`
      : sql``;
    return sql`(LOWER(j.title) = ${trimmed.toLowerCase()}) DESC, (j.title LIKE ${prefixPattern}) DESC, (j.title LIKE ${pattern}) DESC${phraseClause}, MATCH(j.title) AGAINST (${fulltext.booleanQuery} IN BOOLEAN MODE) DESC, ${newestOrder}`;
  }
  const expanded = titleExpandedGroupsSql(trimmed);
  const titleTermsClause = expanded ? sql`, (${expanded}) DESC` : sql``;
  return sql`(LOWER(j.title) = ${trimmed.toLowerCase()}) DESC, (j.title LIKE ${prefixPattern}) DESC, (j.title LIKE ${pattern}) DESC${titleTermsClause}, (LOWER(c.name) = ${trimmed.toLowerCase()}) DESC, ${newestOrder}`;
}

function pageOrderBy(query: JobsResultsQuery, locationFirstFilter?: SQL): SQL {
  const newestOrder = sql`j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC`;
  const trimmed = query.q.trim();
  const companyFirst = companyNameSearchSql(trimmed);
  const withCompanyFirst = (order: SQL) => companyFirst ? sql`(${companyFirst}) DESC, ${order}` : order;
  // D-441: jobs in the chosen place come first, then the rest of the matches.
  const withLocationFirst = (order: SQL) => locationFirstFilter ? sql`CASE WHEN ${locationFirstFilter} THEN 0 ELSE 1 END, ${order}` : order;
  if (query.sort !== "relevant" || !trimmed) return withLocationFirst(withCompanyFirst(newestOrder));
  // SEARCH-employer-diversity (D-1270): the relevance order stays the ranking, and the employer round-robin
  // spreads it so one employer cannot fill a page: every employer's best match comes before any employer's
  // overflow. The location-first and company-first buckets stay outer, so jobs in the chosen place and a
  // named company's own jobs still come first.
  const relevance = relevantOrder(trimmed);
  const buckets: SQL[] = [];
  if (locationFirstFilter) buckets.push(sql`CASE WHEN ${locationFirstFilter} THEN 0 ELSE 1 END`);
  if (companyFirst) buckets.push(sql`CASE WHEN ${companyFirst} THEN 0 ELSE 1 END`);
  const bucket = buckets.length ? sql.join(buckets, sql`, `) : sql`CASE WHEN 1 = 1 THEN 0 ELSE 1 END`;
  const employerRank = sql`ROW_NUMBER() OVER (PARTITION BY ${bucket}, j.companyId ORDER BY ${relevance})`;
  const relevancePosition = sql`ROW_NUMBER() OVER (PARTITION BY ${bucket} ORDER BY ${relevance})`;
  return sql`${bucket}, ${employerRank}, ${relevancePosition}`;
}

/** Jobs at companies whose existing referrer-presence verdict is "present"; empty never matches. */
const presentCompanies = (ids?: ReadonlySet<number>): SQL => {
  if (!ids || ids.size === 0) return sql`FALSE`;
  return sql`c.id IN (${sql.join(Array.from(ids).map(id => sql`${id}`), sql`, `)})`;
};
const hasPostedSalary = sql`(j.salaryMin IS NOT NULL OR j.salaryMax IS NOT NULL)`;

/**
 * JOBS-search-one-match (owner, 1 Jan 2027): the clauses every facet branch applies - the row is open, its company
 * is listed, its source is verified, and it matches the text. Split out of predicates() so the combined aggregate
 * statement can evaluate this once in a CTE instead of once per branch: the EXPLAIN ANALYZE of the shipped shape
 * shows the same full-text index search and the same join repeated in all six branches, 18-20ms and 4,730 rows each,
 * and the six branch times sum to the 1,175ms a facet-cache miss costs on the live site.
 *
 * The filter clauses below stay in their own function because a facet must be able to ignore its own filter: that is
 * what makes "remote" show the other work modes' counts rather than only its own.
 */
function matchPredicates(query: JobsResultsQuery): SQL {
  const clauses: SQL[] = [sql`j.closedAt IS NULL`, sql`s.status = 'verified'`, sql`c.status = 'listed'`];
  if (query.q) {
    const titlePredicate = titleSearchPredicate(query.q);
    const companyPredicate = companyNameSearchSql(query.q);
    if (!companyPredicate) clauses.push(titlePredicate);
    else if (!queryHasJobTitleWords(query.q)) clauses.push(sql`(${titlePredicate} OR ${companyPredicate})`);
    else {
      const terms = mixedTitleTermsSql(query.q, sql`j.title`, sql`c.name`);
      clauses.push(terms ? sql`(${titlePredicate} OR ${terms})` : titlePredicate);
    }
  }
  return sql.join(clauses, sql` AND `);
}

/** The filters a branch applies, minus the one facet it is counting. TRUE when the request set none. */
function filterPredicates(query: JobsResultsQuery, now: Date, except?: Dimension, locationFilter?: SQL, presentIds?: ReadonlySet<number>): SQL {
  const clauses: SQL[] = [];
  if (query.location && except !== "locations") clauses.push(locationFilter ?? sql`FALSE`);
  if (query.company?.length && except !== "companies") {
    clauses.push(sql`c.slug IN (${sql.join(query.company.map(slug => sql`${slug}`), sql`, `)})`);
  }
  if (query.workMode && except !== "workModes") clauses.push(sql`j.workMode = ${query.workMode}`);
  if (query.level && except !== "levels") clauses.push(sql`j.level = ${query.level}`);
  if (query.function && except !== "functions") clauses.push(sql`j.jobFunction = ${query.function}`);
  if (query.posted && except !== "posted") clauses.push(recent(now, JOBS_RESULTS_POSTED[query.posted]));
  if (query.employmentType && except !== "employmentTypes") clauses.push(sql`j.employmentType = ${query.employmentType}`);
  if (query.postedSalary && except !== "postedSalary") clauses.push(hasPostedSalary);
  if (query.referrer && except !== "referrer") clauses.push(presentCompanies(presentIds));
  if (query.industry && except !== "industries") clauses.push(sql`c.industry = ${query.industry}`);
  return clauses.length > 0 ? sql.join(clauses, sql` AND `) : sql`TRUE`;
}

function predicates(query: JobsResultsQuery, now: Date, except?: Dimension, locationFilter?: SQL, presentIds?: ReadonlySet<number>): SQL {
  return sql`${matchPredicates(query)} AND ${filterPredicates(query, now, except, locationFilter, presentIds)}`;
}

function buildSummaryQuery(query: JobsResultsQuery, now: Date, where: SQL, presentIds?: ReadonlySet<number>, locationFirstFilter?: SQL): SQL {
  const columns: SQL[] = [sql`COUNT(*) AS total`];
  // D-441/D-728: the count of matches in the `loc` place, so /explore can show it beside the worldwide total.
  if (locationFirstFilter) columns.push(sql`COUNT(CASE WHEN ${locationFirstFilter} THEN 1 END) AS ${sql.identifier("location_total")}`);
  // D-755/D-452 (8): the newest source fetch time behind this list, read in the same summary scan.
  columns.push(sql`MAX(s.lastFetchedAt) AS ${sql.identifier("updated_at")}`);
  for (const window of Object.keys(JOBS_RESULTS_POSTED)) {
    const days = JOBS_RESULTS_POSTED[window as keyof typeof JOBS_RESULTS_POSTED];
    columns.push(query.posted
      ? sql`NULL AS ${sql.identifier(`posted_${window}`)}`
      : sql`COUNT(CASE WHEN ${recent(now, days)} THEN 1 END) AS ${sql.identifier(`posted_${window}`)}`);
  }
  columns.push(query.postedSalary
    ? sql`NULL AS ${sql.identifier("posted_salary")}`
    : sql`COUNT(CASE WHEN ${hasPostedSalary} THEN 1 END) AS ${sql.identifier("posted_salary")}`);
  // presentCompanies() renders FALSE for an empty set, so an absent presence verdict counts zero.
  columns.push(query.referrer
    ? sql`NULL AS ${sql.identifier("referrer_count")}`
    : sql`COUNT(CASE WHEN ${presentCompanies(presentIds)} THEN 1 END) AS ${sql.identifier("referrer_count")}`);
  for (const mode of WORK_MODES) {
    columns.push(query.workMode
      ? sql`NULL AS ${sql.identifier(`work_${mode}`)}`
      : sql`COUNT(CASE WHEN j.workMode = ${mode} THEN 1 END) AS ${sql.identifier(`work_${mode}`)}`);
  }
  for (const type of JOBS_RESULTS_EMPLOYMENT_TYPES) {
    columns.push(query.employmentType
      ? sql`NULL AS ${sql.identifier(`employment_${type}`)}`
      : sql`COUNT(CASE WHEN j.employmentType = ${type} THEN 1 END) AS ${sql.identifier(`employment_${type}`)}`);
  }
  return sql`SELECT ${sql.join(columns, sql`, `)} ${source} WHERE ${where}`;
}

/** One UNION ALL statement for the grouped small facets and every scalar facet whose own filter is set. */
function buildFacetUnion(query: JobsResultsQuery, now: Date, locationFilter?: SQL, presentIds?: ReadonlySet<number>): SQL {
  const branch = (facet: string, value: SQL, dimension: Dimension, extra: SQL = sql``) => {
    const grouped = sql`CAST(${value} AS CHAR(255))`;
    return sql`
    SELECT ${sqlString(facet)} AS facet, ${grouped} AS a, CAST('' AS CHAR(255)) AS b, COUNT(*) AS count ${source}
    WHERE ${predicates(query, now, dimension, locationFilter, presentIds)} ${extra} GROUP BY ${grouped}`;
  };
  const branches: SQL[] = [
    branch("levels", sql`j.level`, "levels"),
    branch("functions", sql`j.jobFunction`, "functions", sql`AND j.jobFunction IS NOT NULL`),
  ];
  if (query.workMode) branches.push(branch("workModes", sql`j.workMode`, "workModes"));
  if (query.employmentType) branches.push(branch("employmentTypes", sql`j.employmentType`, "employmentTypes", sql`AND j.employmentType IS NOT NULL AND j.employmentType <> 'unknown'`));
  if (query.posted) {
    for (const [window, days] of Object.entries(JOBS_RESULTS_POSTED)) {
      branches.push(sql`
        SELECT 'posted' AS facet, ${sqlString(window)} AS a, CAST('' AS CHAR(255)) AS b, COUNT(*) AS count ${source}
        WHERE ${predicates(query, now, "posted", locationFilter, presentIds)} AND ${recent(now, days)}`);
    }
  }
  if (query.postedSalary) branches.push(sql`
    SELECT 'postedSalary' AS facet, 'posted' AS a, CAST('' AS CHAR(255)) AS b, COUNT(*) AS count ${source}
    WHERE ${predicates(query, now, "postedSalary", locationFilter, presentIds)} AND ${hasPostedSalary}`);
  if (query.referrer) branches.push(sql`
    SELECT 'referrer' AS facet, 'verified' AS a, CAST('' AS CHAR(255)) AS b, COUNT(*) AS count ${source}
    WHERE ${predicates(query, now, "referrer", locationFilter, presentIds)} AND ${presentCompanies(presentIds)}`);
  return sql.join(branches, sql` UNION ALL `);
}

/** All aggregates scan eligible matches, never a limited search candidate set or page. */
export function buildJobExplorerQueries(input: JobsResultsQuery, now: Date, locationFilter?: SQL, presentIds?: ReadonlySet<number>, locationFirstFilter?: SQL): JobExplorerQueries {
  const query = jobsResultsQuerySchema.parse(input);
  z.date().parse(now);
  const where = predicates(query, now, undefined, locationFilter, presentIds);
  return {
    summary: buildSummaryQuery(query, now, where, presentIds, locationFirstFilter),
    // Each distinct stored location list once (FIRSTVISIT-location-facets): the resolver groups them by place.
    // Hashing the whole TEXT keeps lists apart that a prefix sort would merge.
    locations: sql`SELECT ANY_VALUE(j.locations) AS locations, j.workMode AS workMode, COUNT(*) AS count ${source}
      WHERE ${predicates(query, now, "locations", locationFilter, presentIds)} GROUP BY SHA2(j.locations, 256), j.workMode`,
    companies: sql`SELECT c.slug AS slug, c.name AS name, COUNT(*) AS count ${source}
      WHERE ${predicates(query, now, "companies", locationFilter, presentIds)}
      GROUP BY c.id, c.slug, c.name ORDER BY count DESC, c.name ASC`,
    industries: sql`SELECT c.industry AS value, COUNT(*) AS count ${source}
      WHERE ${predicates(query, now, "industries", locationFilter, presentIds)} AND c.industry <> ''
      GROUP BY c.industry ORDER BY count DESC, c.industry ASC`,
    facetUnion: buildFacetUnion(query, now, locationFilter, presentIds),
    page: sql`SELECT ${jobColumns}${locationFirstFilter ? sql`, CASE WHEN ${locationFirstFilter} THEN 1 ELSE 0 END AS locationMatch` : sql``} ${source} WHERE ${where}
      ORDER BY ${pageOrderBy(query, locationFirstFilter)} LIMIT ${JOBS_RESULTS_PAGE_SIZE} OFFSET ${query.offset}`,
  };
}

/**
 * JOBS-results-round-trips (30 Dec 2026): the five aggregate statements as one.
 *
 * Every branch projects the same three columns - a `kind`, a JSON `payload` and the branch's own row count -
 * so nothing is truncated or coerced on the way through the UNION. A CAST to CHAR(255) would cut a stored
 * location list, and a plain column would turn the counts into strings; JSON keeps both intact, and the
 * summary stays one row from one scan (a row per counter would mean fifteen scans and be slower than the
 * five statements it replaces).
 *
 * The five separate builders stay in place and stay authoritative: e2e/jobs-results.e2e.ts runs both against
 * the same seeded database and compares them, row counts and ordering included.
 */
export function buildCombinedAggregateQuery(input: JobsResultsQuery, now: Date, locationFilter?: SQL, presentIds?: ReadonlySet<number>, locationFirstFilter?: SQL): SQL {
  const query = jobsResultsQuerySchema.parse(input);
  z.date().parse(now);
  // JOBS-search-one-match: the match is computed once, into a materialised id set, and every branch joins back to it
  // on the primary key. MySQL materialises a CTE that more than one branch references, so the full-text search and
  // the three-way join happen once per request instead of once per branch.
  const matched = sql`SELECT j.id AS id ${source} WHERE ${matchPredicates(query)}`;
  const fromMatched = sql`FROM matched m
  INNER JOIN catalogJobs j ON j.id = m.id
  INNER JOIN companies c ON c.id = j.companyId
  INNER JOIN companyJobSources s ON s.id = j.sourceId AND s.companyId = j.companyId`;
  const where = filterPredicates(query, now, undefined, locationFilter, presentIds);
  // The same keys buildSummaryQuery emits, in the same conditional order, so summaryRow's strictObject
  // validates the parsed object exactly as it validates the row today.
  const summary: SQL[] = [sql`'total', COUNT(*)`];
  if (locationFirstFilter) summary.push(sql`'location_total', COUNT(CASE WHEN ${locationFirstFilter} THEN 1 END)`);
  summary.push(sql`'updated_at', MAX(s.lastFetchedAt)`);
  for (const [window, days] of Object.entries(JOBS_RESULTS_POSTED)) {
    summary.push(query.posted
      ? sql`${sqlString(`posted_${window}`)}, NULL`
      : sql`${sqlString(`posted_${window}`)}, COUNT(CASE WHEN ${recent(now, days)} THEN 1 END)`);
  }
  summary.push(query.postedSalary
    ? sql`'posted_salary', NULL`
    : sql`'posted_salary', COUNT(CASE WHEN ${hasPostedSalary} THEN 1 END)`);
  summary.push(query.referrer
    ? sql`'referrer_count', NULL`
    : sql`'referrer_count', COUNT(CASE WHEN ${presentCompanies(presentIds)} THEN 1 END)`);
  for (const mode of WORK_MODES) {
    summary.push(query.workMode
      ? sql`${sqlString(`work_${mode}`)}, NULL`
      : sql`${sqlString(`work_${mode}`)}, COUNT(CASE WHEN j.workMode = ${mode} THEN 1 END)`);
  }
  for (const type of JOBS_RESULTS_EMPLOYMENT_TYPES) {
    summary.push(query.employmentType
      ? sql`${sqlString(`employment_${type}`)}, NULL`
      : sql`${sqlString(`employment_${type}`)}, COUNT(CASE WHEN j.employmentType = ${type} THEN 1 END)`);
  }

  // The facet union's own branches, each keeping its facet name and its two value columns.
  const facetBranch = (facet: string, value: SQL, dimension: Dimension, extra: SQL = sql``) => {
    const grouped = sql`CAST(${value} AS CHAR(255))`;
    // ANY_VALUE around the grouped expression, not the bare one: MySQL's only_full_group_by matches a
    // SELECT item to its GROUP BY item syntactically, and an expression nested inside JSON_OBJECT is not
    // recognised as the same expression - it refuses the statement instead.
    return sql`SELECT 'facet' AS kind, JSON_OBJECT('facet', ${sqlString(facet)}, 'a', ANY_VALUE(${grouped}), 'b', '') AS payload, COUNT(*) AS n ${fromMatched} WHERE ${filterPredicates(query, now, dimension, locationFilter, presentIds)} ${extra} GROUP BY ${grouped}`;
  };
  const facetBranches: SQL[] = [
    facetBranch("levels", sql`j.level`, "levels"),
    facetBranch("functions", sql`j.jobFunction`, "functions", sql`AND j.jobFunction IS NOT NULL`),
  ];
  if (query.workMode) facetBranches.push(facetBranch("workModes", sql`j.workMode`, "workModes"));
  if (query.employmentType) facetBranches.push(facetBranch("employmentTypes", sql`j.employmentType`, "employmentTypes", sql`AND j.employmentType IS NOT NULL AND j.employmentType <> 'unknown'`));
  if (query.posted) {
    for (const [window, days] of Object.entries(JOBS_RESULTS_POSTED)) {
      facetBranches.push(sql`SELECT 'facet' AS kind, JSON_OBJECT('facet', 'posted', 'a', ${sqlString(window)}, 'b', '') AS payload, COUNT(*) AS n ${fromMatched} WHERE ${filterPredicates(query, now, "posted", locationFilter, presentIds)} AND ${recent(now, days)}`);
    }
  }
  if (query.postedSalary) facetBranches.push(sql`SELECT 'facet' AS kind, JSON_OBJECT('facet', 'postedSalary', 'a', 'posted', 'b', '') AS payload, COUNT(*) AS n ${fromMatched} WHERE ${filterPredicates(query, now, "postedSalary", locationFilter, presentIds)} AND ${hasPostedSalary}`);
  if (query.referrer) facetBranches.push(sql`SELECT 'facet' AS kind, JSON_OBJECT('facet', 'referrer', 'a', 'verified', 'b', '') AS payload, COUNT(*) AS n ${fromMatched} WHERE ${filterPredicates(query, now, "referrer", locationFilter, presentIds)} AND ${presentCompanies(presentIds)}`);

  const branches: SQL[] = [
    sql`SELECT 'summary' AS kind, JSON_OBJECT(${sql.join(summary, sql`, `)}) AS payload, COUNT(*) AS n ${fromMatched} WHERE ${where}`,
    sql`SELECT 'locations' AS kind, JSON_OBJECT('locations', ANY_VALUE(j.locations), 'workMode', ANY_VALUE(j.workMode)) AS payload, COUNT(*) AS n ${fromMatched} WHERE ${filterPredicates(query, now, "locations", locationFilter, presentIds)} GROUP BY SHA2(j.locations, 256), j.workMode`,
    sql`SELECT 'companies' AS kind, JSON_OBJECT('slug', ANY_VALUE(c.slug), 'name', ANY_VALUE(c.name)) AS payload, COUNT(*) AS n ${fromMatched} WHERE ${filterPredicates(query, now, "companies", locationFilter, presentIds)} GROUP BY c.id, c.slug, c.name`,
    sql`SELECT 'industries' AS kind, JSON_OBJECT('value', ANY_VALUE(c.industry)) AS payload, COUNT(*) AS n ${fromMatched} WHERE ${filterPredicates(query, now, "industries", locationFilter, presentIds)} AND c.industry <> '' GROUP BY c.industry`,
    ...facetBranches,
  ];
  return sql`WITH matched AS (${matched}) ${sql.join(branches, sql` UNION ALL `)}`;
}

/** One combined-aggregate row: the branch it came from, its JSON payload, and its own count. */
const combinedAggregateRow = z.strictObject({
  // mysql2 hands a JSON expression back as a string on this driver configuration and as an object on
  // others, so both are accepted here rather than assumed.
  kind: z.string(),
  payload: z.union([z.string(), z.record(z.string(), z.unknown())]),
  // Passed through, not validated here: the schemas this feeds (summaryRow, countRow, ...) own the
  // contract, and `count` is declared below this block.
  n: z.union([z.number(), z.string()]),
});

/**
 * The five aggregate result sets, rebuilt from one statement, in the shape `snapshot.execute` returns so
 * every existing `rows(schema, ...)` call validates them exactly as it validated the separate reads.
 *
 * The ordering the separate builders get from ORDER BY (companies and industries by count, then name) is
 * applied here: a UNION branch cannot carry its own ORDER BY, and sorting differently is a behaviour change.
 */
export async function readCombinedAggregates(snapshot: JobExplorerSnapshot, statement: SQL): Promise<AggregateSets> {
  const parsed = rows(combinedAggregateRow, await snapshot.execute(statement));
  const payloadOf = (row: { payload: string | Record<string, unknown> }): Record<string, unknown> =>
    typeof row.payload === "string" ? z.record(z.string(), z.unknown()).parse(JSON.parse(row.payload)) : row.payload;
  // Object.assign, not a spread: the payload's keys are dynamic, and a spread of a Record into an object
  // literal narrows to the keys the literal names.
  const of = (kind: string): Array<Record<string, unknown>> =>
    parsed.filter(row => row.kind === kind).map(row => Object.assign({}, payloadOf(row), { count: row.n }));
  // The summary row carries its counters inside the payload and nothing else: attaching the branch's own
  // row count here would add a key the separate summary row does not have.
  const summary = parsed.filter(row => row.kind === "summary").map(row => payloadOf(row));
  if (summary.length !== 1) throw new Error("Invalid job search total");
  const locations = of("locations").map(row => ({ locations: row.locations, workMode: row.workMode, count: row.count }));
  const companies = of("companies")
    .map(row => ({ slug: row.slug, name: row.name, count: row.count }))
    .sort((a, b) => Number(b.count) - Number(a.count) || String(a.name).localeCompare(String(b.name)));
  const industries = of("industries")
    .map(row => ({ value: row.value, count: row.count }))
    .sort((a, b) => Number(b.count) - Number(a.count) || String(a.value).localeCompare(String(b.value)));
  const facetUnion = of("facet").map(row => ({ facet: row.facet, a: row.a, b: "", count: row.count }));
  const wrap = (values: unknown[]): object => [values, []];
  return { summary: wrap(summary), locations: wrap(locations), companies: wrap(companies), industries: wrap(industries), facetUnion: wrap(facetUnion) };
}

/** One eligible open job by id, read straight from its primary key without the search predicate. */
export function buildJobByIdQuery(input: number): SQL {
  const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).parse(input);
  return sql`SELECT ${jobColumns} ${source}
    WHERE j.closedAt IS NULL AND s.status = 'verified' AND c.status = 'listed' AND j.id = ${id} LIMIT 1`;
}

const count = z.union([
  z.number(), z.string().regex(/^(?:0|[1-9]\d*)$/).transform(Number),
]).pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER));
const countRow = z.strictObject({ value: z.string(), count });
const companyCountRow = z.strictObject({ slug: z.string(), name: z.string(), count });
const totalRow = z.strictObject({ total: count });
const storedLocations = z.string().transform((text, ctx) => {
  try { return JSON.parse(text); }
  catch { ctx.addIssue({ code: "custom", message: "Invalid stored locations JSON" }); return z.NEVER; }
});
/** D-761: clamp a stored list over the public contract maximum before the contract parse, so one oversized row never fails the page. */
const storedLocationsWithinContract = storedLocations.transform((value, ctx) => {
  if (!Array.isArray(value)) return value;
  return value.slice(0, JOB_CATALOG_MAX_LOCATIONS);
});
const locationFacetRow = z.strictObject({ locations: storedLocationsWithinContract.pipe(z.array(z.string())), workMode: z.string(), count });
const nullableCount = count.nullable();
// Raw Drizzle execute() preserves MySQL TIMESTAMP strings rather than mapping Dates.
const storedUpdatedAt = z.union([
  z.date().transform(date => date.toISOString()),
  z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/)
    .transform(value => `${value.replace(" ", "T")}Z`),
  z.string().datetime(),
]).nullable();
const summaryRow = z.strictObject({
  total: count,
  location_total: nullableCount.optional(),
  updated_at: storedUpdatedAt,
  posted_salary: nullableCount,
  referrer_count: nullableCount,
  ...Object.fromEntries(Object.keys(JOBS_RESULTS_POSTED).map(window => [`posted_${window}`, nullableCount])),
  ...Object.fromEntries(WORK_MODES.map(mode => [`work_${mode}`, nullableCount])),
  ...Object.fromEntries(JOBS_RESULTS_EMPLOYMENT_TYPES.map(type => [`employment_${type}`, nullableCount])),
});
const facetUnionRow = z.strictObject({ facet: z.string(), a: z.string(), b: z.literal(""), count });
const salaryAmount = z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().nonnegative().max(2_147_483_647)).nullable();
const storedEmploymentType = z.enum([...JOBS_RESULTS_EMPLOYMENT_TYPES, "unknown"]).nullable();
const pageRow = jobsResultsJobSchema.omit({ referrerPresence: true, employmentType: true, postedSalary: true }).extend({
  companyId: z.number().int().positive(),
  locations: storedLocationsWithinContract.pipe(jobsResultsJobSchema.shape.locations),
  // D-441/D-728: the page query's CASE WHEN returns 1/0; absent when no `loc` was sent.
  locationMatch: z.union([z.boolean(), z.number(), z.string().regex(/^[01]$/).transform(Number)]).transform(value => Boolean(Number(value))).optional(),
  // Raw Drizzle execute() preserves MySQL TIMESTAMP strings rather than mapping Dates.
  // Parse that exact UTC storage format at this boundary; malformed dates still fail closed.
  publishedAt: z.union([
    z.date().transform(date => date.toISOString()),
    z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/)
      .transform(value => `${value.replace(" ", "T")}Z`).pipe(jobsResultsJobSchema.shape.publishedAt.unwrap()),
    jobsResultsJobSchema.shape.publishedAt,
  ]),
  employmentType: storedEmploymentType,
  // SEO-job-posting-required-fields (owner, 24 Dec 2026): the job page turns this into its
  // JobPosting validThrough. Raw SQL hands back MySQL TIMESTAMP strings, so it parses exactly as
  // publishedAt does; absent stays absent, and the page then emits no validThrough.
  lastSeenAt: z.union([
    z.date().transform(date => date.toISOString()),
    z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/)
      .transform(value => `${value.replace(" ", "T")}Z`),
  ]).nullable().optional(),
  // JOBS-full-read (owner, 25 Dec 2026): the last full read that returned this posting, and the only field the page
  // derives validThrough from. Null means no honest date: the page then emits no validThrough at all.
  lastFullReadAt: z.union([
    z.date().transform(date => date.toISOString()),
    z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/)
      .transform(value => `${value.replace(" ", "T")}Z`),
  ]).nullable().optional(),
  salaryMin: salaryAmount,
  salaryMax: salaryAmount,
  salaryCurrency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  salaryPeriod: jobsResultsSalaryPeriodSchema.nullable(),
}).transform(({ employmentType, salaryMin, salaryMax, salaryCurrency, salaryPeriod, ...row }) => ({
  ...row,
  // "unknown" is the provider's own unstated marker; the public projection only states known types.
  employmentType: employmentType === "unknown" ? null : employmentType,
  postedSalary: salaryMin === null && salaryMax === null
    ? null
    : jobsResultsPostedSalarySchema.parse({ min: salaryMin, max: salaryMax, currency: salaryCurrency, period: salaryPeriod }),
}));

const sitemapRow = z.strictObject({
  id: z.number().int().positive(),
  // Same UTC storage format as publishedAt, kept as a date for <lastmod>; a missing date is allowed.
  lastmod: z.union([
    z.date().transform(date => date.toISOString()),
    z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/).transform(value => `${value.replace(" ", "T")}Z`),
    z.null(),
  ]).transform(value => (value === null ? null : value.slice(0, 10))),
});
const sitemapSliceRow = sitemapRow.extend({ title: z.string().nullable() });

function rows<T extends z.ZodType>(schema: T, result: object): z.output<T>[] {
  return z.tuple([z.array(schema), z.array(z.object({}).passthrough())]).parse(result)[0];
}

function companyFacetFromRows(values: Array<{ slug: string; name: string; count: number }>): Array<{ slug: string; name: string; count: number }> {
  if (new Set(values.map(row => row.slug)).size !== values.length) throw new Error("Duplicate job search company facet");
  return values;
}

function facetFromRows(values: Array<{ value: string; count: number }>): Record<string, number> {
  if (new Set(values.map(row => row.value)).size !== values.length) throw new Error("Duplicate job search facet");
  return Object.fromEntries(values.map(row => [row.value, row.count]));
}

/** The column list every catalog projection reads; one definition so the page and a single job cannot drift. */
const jobColumns = sql`j.id AS id, j.companyId AS companyId, c.slug AS companySlug, c.name AS companyName,
      j.title AS title, j.locations AS locations, j.workMode AS workMode, j.department AS department,
      j.jobFunction AS jobFunction, j.level AS level, j.applyUrl AS applyUrl, j.snippet AS snippet,
      j.publishedAt AS publishedAt, j.employmentType AS employmentType, j.salaryMin AS salaryMin,
      j.salaryMax AS salaryMax, j.salaryCurrency AS salaryCurrency, j.salaryPeriod AS salaryPeriod,
      j.lastSeenAt AS lastSeenAt, j.lastFullReadAt AS lastFullReadAt`;

/** D-771: how many listed company names the stripped-query check reads to spot a word that is part of a name. */
const COMPANY_SEARCH_WORD_MATCH_LIMIT = 20;

/**
 * D-771/D-870: "stripe careers", "google jobs", "jobs at stripe", "stripe job openings", "jobs for
 * stripe", "work at stripe" — when the whole query names no listed
 * company and no job title, strip the company-search word (D-765/D-870's helper) and search the remaining
 * words when they name a listed company, so the company's own jobs lead (companyFirst), newest first.
 * The whole-query match always wins, and a word that is part of a company's own name is never stripped.
 */
async function resolveCompanySearchWordQuery(snapshot: JobExplorerSnapshot, query: JobsResultsQuery): Promise<JobsResultsQuery> {
  const trimmed = query.q.trim();
  if (!trimmed || queryHasJobTitleWords(trimmed)) return query;
  const stripped = stripCompanySearchWord(trimmed);
  if (!stripped) return query;
  const listedNames = async (predicate: SQL): Promise<string[]> => rows(
    z.strictObject({ name: z.string() }),
    await snapshot.execute(sql`SELECT c.name AS name FROM companies c WHERE c.status = 'listed' AND ${predicate} LIMIT ${COMPANY_SEARCH_WORD_MATCH_LIMIT}`),
  ).map(row => row.name);
  const whole = companyNameSearchSql(trimmed);
  if (whole && (await listedNames(whole)).length > 0) return query;
  const remaining = companyNameSearchSql(stripped.query);
  if (!remaining) return query;
  const matches = await listedNames(remaining);
  if (matches.length === 0) return query;
  const wordInName = matches.some(name => {
    const nameWords = normalizeCompanyName(name).split(" ");
    return stripped.words.some(word => nameWords.includes(word));
  });
  if (wordInName) return query;
  return { ...query, q: stripped.query };
}

const listedCompanyNameRow = z.strictObject({ slug: z.string(), name: z.string() });

/** D-773/D-835: the listed companies a typo correction may name, the directory's own names only. */
async function listedCompanyNames(snapshot: JobExplorerSnapshot): Promise<{ slug: string; name: string }[]> {
  return rows(listedCompanyNameRow, await snapshot.execute(sql`
    SELECT c.slug AS slug, c.name AS name FROM companies c WHERE c.status = 'listed' ORDER BY c.sortOrder ASC, c.id ASC`));
}

/** D-783: whether the words name a listed company, read the way correctedCompanyName reads it. */
function namesListedCompany(companies: readonly { slug: string; name: string }[], text: string): boolean {
  const normalized = normalizeCompanyName(text);
  if (!normalized) return false;
  return companies.some(company => {
    const name = normalizeCompanyName(company.name);
    if (name.startsWith(normalized) || name.includes(normalized)) return true;
    return (COMPANY_NAME_ALIASES[company.slug] ?? []).some(alias => normalizeCompanyName(alias).includes(normalized));
  });
}

/**
 * D-852: whether the words name a listed company exactly — its normalized name or one of its listed
 * other names — so a role word that is only a prefix or substring of a company name ("data" in
 * Databricks, "sales" in Salesloft, "hr" in Anthropic) never keeps the job-search word in the query.
 */
function namesListedCompanyExactly(companies: readonly { slug: string; name: string }[], text: string): boolean {
  const normalized = normalizeCompanyName(text);
  if (!normalized) return false;
  return companies.some(company => normalizeCompanyName(company.name) === normalized
    || (COMPANY_NAME_ALIASES[company.slug] ?? []).some(alias => normalizeCompanyName(alias) === normalized));
}

/**
 * D-966: the words as a leading place plus a company name ("london stripe" -> query "stripe",
 * location "london"). Reuses splitLeadingLocation with a title word appended so the same gazetteer
 * guards decide what is a place; the caller confirms the rest names a listed company exactly.
 */
async function splitLeadingPlaceCompany(phrase: string, isCompanyName?: (word: string) => boolean | Promise<boolean>): Promise<{ query: string; location: string } | null> {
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
 * D-783/D-852: a listed company whose own name contains the stripped job-search word and that the kept
 * words match ("jobs at stripe" with a company named "Stripe Jobs"): the word is part of the company's
 * own name, so it is never stripped.
 */
function jobWordInListedCompanyName(companies: readonly { slug: string; name: string }[], kept: string, words: readonly string[]): boolean {
  const normalized = normalizeCompanyName(kept);
  if (!normalized) return false;
  return companies.some(company => {
    const nameWords = normalizeCompanyName(company.name).split(" ");
    if (!words.some(word => nameWords.includes(word))) return false;
    const name = normalizeCompanyName(company.name);
    return name.startsWith(normalized) || name.includes(normalized)
      || (COMPANY_NAME_ALIASES[company.slug] ?? []).some(alias => normalizeCompanyName(alias).includes(normalized));
  });
}

/**
 * D-773: the listed company a misspelled query clearly meant, using the same D-498 typo index as
 * /api/search; null when the query already names a company or no single company is clearly meant.
 */
function correctedCompanyNameFrom(companies: readonly { slug: string; name: string }[], q: string): string | null {
  if (companies.length === 0) return null;
  const normalized = normalizeCompanyName(q);
  if (!normalized) return null;
  // Same first pass as searchCompaniesForgiving: an exact, prefix, alias or contains match is not a typo.
  const named = namesListedCompany(companies, q);
  if (named) return null;
  const index = buildCompanyTypoIndex(companies.map(company => ({
    value: company,
    names: [company.name, ...(COMPANY_NAME_ALIASES[company.slug] ?? [])].map(normalizeCompanyName),
  })));
  const { corrected } = index.lookup(normalized);
  return corrected ? corrected.name : null;
}

/**
 * D-773/D-835/SEARCH-role-typos/SEARCH-role-typo-company-match: the words to search instead when
 * the literal query finds no jobs. A clearly misspelled role word ("sofware engineer" -> "software
 * engineer", "desiner" -> "designer") is forgiven before a bare company-name typo ("stirpe" ->
 * "Stripe"), so a company prefix match ("desiner" -> Deliveroo) never beats the role word; a mixed
 * company-and-role typo ("stirpe software engineer" -> "Stripe software engineer") and a
 * role-corrected query that still carries a company typo ("stirpe enginer" -> "Stripe engineer")
 * are forgiven too. Null when nothing is clearly meant or the query already names a listed company.
 */
async function correctedTypoQuery(snapshot: JobExplorerSnapshot, q: string): Promise<string | null> {
  let companies: { slug: string; name: string }[] | null = null;
  const listed = async () => companies ??= await listedCompanyNames(snapshot);
  const roleTypo = correctedRoleTypoQuery(q) !== null;
  if (queryHasJobTitleWords(q)) {
    // D-835: a mixed company-and-role query forgives only its company words, keeping the role words.
    if (mixedQueryWords(q) !== null) {
      const mixed = correctedMixedCompanyQuery(await listed(), q)?.correctedQuery ?? null;
      if (mixed) return mixed;
    }
  } else if (!roleTypo) {
    const company = correctedCompanyNameFrom(await listed(), q);
    if (company) return company;
  }
  // SEARCH-role-typos: a clearly misspelled role word ("sofware engineer" -> "software engineer").
  if (!roleTypo) return null;
  const roleCorrected = correctedRoleQuery(await listed(), q);
  if (!roleCorrected) return null;
  // The role-corrected words may still carry a company typo ("stirpe enginer" -> "stirpe engineer").
  if (queryHasJobTitleWords(roleCorrected)) {
    const mixed = correctedMixedCompanyQuery(await listed(), roleCorrected)?.correctedQuery ?? null;
    if (mixed) return mixed;
  }
  return roleCorrected;
}

/** SEARCH-manger-typo: true when the typed query carries a clear role-word typo ("sales manger")
 * that is not a prefix completion ("react" -> "reactjs"); only a typo may win over a loose literal. */
function hasLooseLiteralRoleTypo(rawQuery: string): boolean {
  return rawQuery.trim().split(/\s+/).filter(Boolean).some(token => {
    const corrected = correctedRoleWord(token);
    if (!corrected) return false;
    const folded = token.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    return !(corrected.length > folded.length && corrected.startsWith(folded));
  });
}

/** D-770/D-514 (BUG-2671): the place as the seeker typed it, falling back to the folded place. */
function typedSplitPlace(rawQuery: string, folded: string): string {
  // D-862: a bare whole-query place ("san francisco", "San Francisco") keeps the typed words.
  if (foldLocation(rawQuery) === folded) return rawQuery.trim();
  const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);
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

/** SEARCH-place-typo-query (D-960): true when the corrected word is the tail after "in" (or "in the"). */
function correctedAfterIn(rawQuery: string, typed: string): boolean {
  const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 2 || foldLocation(tokens[tokens.length - 1] ?? "") !== foldLocation(typed)) return false;
  const before = foldLocation(tokens[tokens.length - 2] ?? "");
  if (before === "in") return true;
  return before === "the" && foldLocation(tokens[tokens.length - 3] ?? "") === "in";
}

/** D-868/D-896: the listed company names the D-868 capped LIKE read returns for the normalised text. */
async function listedCompanyNamesMatching(snapshot: JobExplorerSnapshot, text: string): Promise<string[]> {
  const normalized = normalizeCompanyName(text);
  if (!normalized) return [];
  return rows(z.strictObject({ name: z.string() }), await snapshot.execute(sql`
    SELECT c.name AS name FROM companies c WHERE c.status = 'listed' AND LOWER(c.name) LIKE ${likeSearchPattern(normalized).slice(1)} LIMIT ${COMPANY_SEARCH_WORD_MATCH_LIMIT}`))
    .map(company => company.name);
}

/** D-896: whether the text names a listed company exactly; no prefix or contains match (D-852). */
async function listedCompanyNameEquals(snapshot: JobExplorerSnapshot, text: string): Promise<boolean> {
  const normalized = normalizeCompanyName(text);
  if (!normalized) return false;
  return (await listedCompanyNamesMatching(snapshot, text)).some(name => normalizeCompanyName(name) === normalized);
}

/**
 * D-868: whether a place split that names a listed company should read as the company instead. The "at"
 * connector ("engineer at sofi") always prefers the company; a role word beside the company or the "in"
 * form ("sofi engineer", "engineer in sofi") prefers it only when the split location is a gazetteer alias,
 * not the place's own name, so "engineer in phoenix" stays the city.
 */
async function companyPlaceAliasWins(snapshot: JobExplorerSnapshot, rawQuery: string, split: { query: string; location: string }): Promise<boolean> {
  if (!queryHasJobTitleWords(rawQuery)) return false;
  if (!normalizeCompanyName(split.location)) return false;
  const atConnector = stripRoleAtConnector(rawQuery) !== rawQuery;
  if (!atConnector && !(await isPlaceAliasOnly(split.location))) return false;
  return listedCompanyNameEquals(snapshot, split.location);
}

/** D-868: "engineer in sofi" -> "engineer sofi" when the place split names a listed company; other queries unchanged. */
function companyPlaceQuery(rawQuery: string, split: { query: string; location: string }): string {
  const tokens = rawQuery.trim().split(/\s+/).filter(Boolean);
  const locationTokens = split.location.split(" ");
  if (tokens.length <= locationTokens.length) return rawQuery;
  const tail = tokens.slice(tokens.length - locationTokens.length);
  if (foldLocation(tail.join(" ")) !== split.location) return rawQuery;
  const before = tokens.slice(0, tokens.length - locationTokens.length);
  if (before.length < 2 || before[before.length - 1]?.toLowerCase() !== "in") return rawQuery;
  return [...before.slice(0, -1), ...tail].join(" ");
}

/**
 * JOBS-results-round-trips (31 Dec 2026): the five aggregate reads, from one statement when the adapter can
 * run it and from five when it cannot. The combined builder is only rendered when the adapter takes it, so
 * an adapter without the capability pays nothing for it.
 */
async function readAggregateSets(snapshot: JobExplorerSnapshot, plan: JobExplorerQueries, combined: () => SQL): Promise<AggregateSets> {
  if (snapshot.executeAggregates) return snapshot.executeAggregates(combined());
  return {
    summary: await snapshot.execute(plan.summary),
    locations: await snapshot.execute(plan.locations),
    companies: await snapshot.execute(plan.companies),
    industries: await snapshot.execute(plan.industries),
    facetUnion: await snapshot.execute(plan.facetUnion),
  };
}

/** One results read in the caller's snapshot: aggregates (cached 60 s) and the fresh page. */
async function readJobResults(
  snapshot: JobExplorerSnapshot,
  query: JobsResultsQuery,
  now: Date,
  places: JobPlaceResolver,
  facetCache: Map<string, CachedFacets>,
  split: { splitQuery?: string; splitWorkMode?: "remote" | "hybrid" | "onsite"; splitLocation?: string; splitPlaceOnly?: true; splitBareJobQuery?: true; splitEmploymentType?: JobsResultsEmploymentType; splitLevel?: JobLevel } = {},
): Promise<JobsResultsResponse> {
  const cacheKey = facetCacheKey(query);
  const cached = facetCache.get(cacheKey);
  const cachedAge = cached === undefined ? -1 : now.getTime() - cached.at;
  const cachedFresh = cached !== undefined && cachedAge >= 0 && cachedAge < JOB_EXPLORER_FACET_CACHE_TTL_MS;
  // Taken with the lookup, so the line can say whether the key was there when this read asked and whether it is
  // there when the read finishes - the two together separate "not written" from "written by an overtaking request".
  const sizeAtLookup = facetCache.size;
  const cacheState: "hit" | "miss_stale" | "miss_absent" = cachedFresh ? "hit" : cached === undefined ? "miss_absent" : "miss_stale";
  let aggregates: CachedFacets;
  let effectiveQuery: JobsResultsQuery;
  if (cachedFresh && cached) {
    aggregates = cached;
    // D-771: the cache keeps the resolved words only; the page uses this request's offset and sort.
    effectiveQuery = cached.resolvedQ === query.q ? query : { ...query, q: cached.resolvedQ };
  } else {
    // D-771: resolve a company-search word ("stripe careers") before any read that depends on q.
    effectiveQuery = await resolveCompanySearchWordQuery(snapshot, query);
    let locationFilter: SQL | undefined;
    let locationFirstFilter: SQL | undefined;
    if (effectiveQuery.location || effectiveQuery.loc) {
      // One vocabulary read in the same snapshot, before counts or pagination.
      // Only q narrows it: each facet must still be able to remove its own filter.
      const vocabulary = rows(z.strictObject({ locations: z.string(), workMode: z.string() }), await snapshot.execute(sql`
        SELECT DISTINCT j.locations AS locations, j.workMode AS workMode ${source}
        WHERE ${predicates(jobsResultsQuerySchema.parse({ q: effectiveQuery.q }), now)}`));
      if (effectiveQuery.location) locationFilter = await jobPlaceFilter(effectiveQuery.location, vocabulary, { locations: sql`j.locations`, workMode: sql`j.workMode` }, places);
      if (effectiveQuery.loc) locationFirstFilter = await jobPlaceFilter(effectiveQuery.loc, vocabulary, { locations: sql`j.locations`, workMode: sql`j.workMode` }, places);
    }
    // The referrer facet counts the existing presence verdict; the snapshot is read-only.
    const presentIds = await snapshot.presentCompanyIdsAll();
    const aggregatePlan = buildJobExplorerQueries(effectiveQuery, now, locationFilter, presentIds, locationFirstFilter);
    // JOBS-results-round-trips (31 Dec 2026): one statement for the five aggregate sets on an adapter that
    // can run it. The five builders stay authoritative; the e2e guard compares both against one database.
    const aggregateSets = await readAggregateSets(snapshot, aggregatePlan,
      () => buildCombinedAggregateQuery(effectiveQuery, now, locationFilter, presentIds, locationFirstFilter));
    const summaryRows = rows(summaryRow, aggregateSets.summary);
    if (summaryRows.length !== 1 || !summaryRows[0]) throw new Error("Invalid job search total");
    const summaryValues: Record<string, number | string | null> = Object.fromEntries(Object.entries(summaryRows[0]));
    const requireCount = (key: string): number => {
      const value = summaryValues[key];
      if (typeof value !== "number") throw new Error(`Missing job search aggregate: ${key}`);
      return value;
    };
    const requireNull = (key: string): void => {
      if (summaryValues[key] !== null) throw new Error(`Unexpected job search aggregate: ${key}`);
    };
    const total = count.parse(summaryValues.total);
    const locationTotal = locationFirstFilter ? requireCount("location_total") : undefined;
    const updatedAt = summaryRows[0].updated_at ?? undefined;
    const locationRows = aggregateSets.locations;
    const companyRows = aggregateSets.companies;
    const industryRows = aggregateSets.industries;
    const union = new Map<string, Map<string, number>>();
    for (const facetRow of rows(facetUnionRow, aggregateSets.facetUnion)) {
      const values = union.get(facetRow.facet) ?? new Map<string, number>();
      if (values.has(facetRow.a)) throw new Error("Duplicate job search facet");
      values.set(facetRow.a, facetRow.count);
      union.set(facetRow.facet, values);
    }
    // Each filtered scalar facet must arrive from the union; unfiltered ones from the summary.
    const expectedFacets = new Set<string>(["levels", "functions"]);
    if (query.workMode) expectedFacets.add("workModes");
    if (query.employmentType) expectedFacets.add("employmentTypes");
    if (query.posted) expectedFacets.add("posted");
    if (query.postedSalary) expectedFacets.add("postedSalary");
    if (query.referrer) expectedFacets.add("referrer");
    union.forEach((_values, name) => { if (!expectedFacets.has(name)) throw new Error("Unknown job search facet"); });
    const groupedObject = (name: string): Record<string, number> => {
      const result: Record<string, number> = {};
      union.get(name)?.forEach((value, key) => { result[key] = value; });
      return result;
    };
    const unionSingle = (name: string, key: string): Record<string, number> => {
      const values = union.get(name);
      const value = values?.get(key);
      if (values?.size !== 1 || value === undefined) throw new Error(`Invalid job search facet: ${name}`);
      return { [key]: value };
    };
    const workModes: Record<string, number> = {};
    const employmentTypes: Record<string, number> = {};
    if (query.workMode) {
      union.get("workModes")?.forEach((value, key) => { workModes[key] = value; });
      for (const mode of WORK_MODES) requireNull(`work_${mode}`);
    } else {
      for (const mode of WORK_MODES) {
        const value = requireCount(`work_${mode}`);
        if (value > 0) workModes[mode] = value;
      }
    }
    if (query.employmentType) {
      union.get("employmentTypes")?.forEach((value, key) => { employmentTypes[key] = value; });
      for (const type of JOBS_RESULTS_EMPLOYMENT_TYPES) requireNull(`employment_${type}`);
    } else {
      for (const type of JOBS_RESULTS_EMPLOYMENT_TYPES) {
        const value = requireCount(`employment_${type}`);
        if (value > 0) employmentTypes[type] = value;
      }
    }
    const posted: Record<string, number> = {};
    if (query.posted) {
      const values = union.get("posted");
      for (const window of Object.keys(JOBS_RESULTS_POSTED)) {
        const value = values?.get(window);
        if (value === undefined) throw new Error("Invalid job search facet: posted");
        posted[window] = value;
        requireNull(`posted_${window}`);
      }
      if (values?.size !== Object.keys(JOBS_RESULTS_POSTED).length) throw new Error("Invalid job search facet: posted");
    } else {
      for (const window of Object.keys(JOBS_RESULTS_POSTED)) posted[window] = requireCount(`posted_${window}`);
    }
    if (query.postedSalary) requireNull("posted_salary");
    if (query.referrer) requireNull("referrer_count");
    const facets: JobsResultsFacets = {
      locations: jobPlaceFacets(rows(locationFacetRow, locationRows), places),
      companies: companyFacetFromRows(rows(companyCountRow, companyRows)),
      workModes,
      levels: groupedObject("levels"), functions: groupedObject("functions"),
      posted,
      employmentTypes,
      postedSalary: query.postedSalary ? unionSingle("postedSalary", "posted") : { posted: requireCount("posted_salary") },
      referrer: query.referrer ? unionSingle("referrer", "verified") : { verified: requireCount("referrer_count") },
      industries: facetFromRows(rows(countRow, industryRows)),
    };
    aggregates = { at: now.getTime(), total, ...(locationTotal === undefined ? {} : { locationTotal }), ...(updatedAt === undefined ? {} : { updatedAt }), facets, locationFilter, locationFirstFilter, presentIds, resolvedQ: effectiveQuery.q };
  }
  // A cached aggregate keeps the presence set it was counted with, so total and page always agree.
  const plan = buildJobExplorerQueries(effectiveQuery, now, aggregates.locationFilter, aggregates.presentIds, aggregates.locationFirstFilter);
  // A seeker can page past the end of a catalog that moved under them: the aggregate may be a cached count
  // taken before rows expired, so an offset at or past the total is an ordinary empty page with the true
  // total and facets, never a server error. The invariant below still catches a page that is too long or
  // longer than the total allows, which is a real inconsistency.
  const readPage = rows(pageRow, await snapshot.execute(plan.page));
  const page = query.offset >= aggregates.total ? [] : readPage;
  if (page.length > JOBS_RESULTS_PAGE_SIZE || page.length > Math.max(0, aggregates.total - query.offset)) throw new Error("Invalid job search page");
  const ids = Array.from(new Set(page.map(job => job.companyId)));
  // JOBS-results-round-trips (30 Dec 2026): the page's companies are a subset of the set the aggregates
  // were counted with, so asking for their presence again is the same question twice - two more round
  // trips on a hop that costs ~96ms. The set is kept with the aggregates, so a cached read pays nothing
  // here either, and it comes from the same snapshot, so the page and the referrer count cannot disagree.
  const present = aggregates.presentIds
    ? new Set(ids.filter(id => aggregates.presentIds?.has(id)))
    : ids.length ? await snapshot.presentCompanyIds(ids) : new Set<number>();
  const jobs = page.map(({ companyId, ...job }) => ({ ...job, referrerPresence: present.has(companyId) ? "present" : "none" }));
  const next = query.offset + jobs.length;
  const nextOffset = jobs.length === JOBS_RESULTS_PAGE_SIZE && next < aggregates.total && next <= JOBS_RESULTS_MAX_OFFSET ? next : null;
  const response = jobsResultsResponseSchema.parse({
    jobs, total: aggregates.total,
    ...(aggregates.locationTotal === undefined ? {} : { locationTotal: aggregates.locationTotal }),
    ...(aggregates.updatedAt === undefined ? {} : { updatedAt: aggregates.updatedAt }),
    ...(split.splitWorkMode === undefined ? {} : { splitWorkMode: split.splitWorkMode }),
    ...(split.splitQuery === undefined ? {} : { splitQuery: split.splitQuery }),
    ...(split.splitLocation === undefined ? {} : { splitLocation: split.splitLocation }),
    ...(split.splitPlaceOnly === true ? { splitPlaceOnly: true as const } : {}),
    ...(split.splitBareJobQuery === true ? { splitBareJobQuery: true as const } : {}),
    ...(split.splitEmploymentType === undefined ? {} : { splitEmploymentType: split.splitEmploymentType }),
    ...(split.splitLevel === undefined ? {} : { splitLevel: split.splitLevel }),
    facets: aggregates.facets, nextOffset,
  });
  if (!cachedFresh) {
    facetCache.delete(cacheKey);
    facetCache.set(cacheKey, aggregates);
    while (facetCache.size > JOB_EXPLORER_FACET_CACHE_MAX) {
      const oldest = facetCache.keys().next().value;
      if (oldest === undefined) break;
      facetCache.delete(oldest);
    }
  }
  // JOBS-cache-instrument: one line per read, after the write above, so `size` reflects the map the next
  // request will look in. Silent unless the switch is on.
  logFacetCacheRead(cacheState, cacheKey, sizeAtLookup, facetCache.size, cached === undefined ? null : Math.round(cachedAge));
  return response;
}

export function createJobExplorerStore(options: JobExplorerStoreOptions = {}): JobExplorerStore {
  const facetCache = new Map<string, CachedFacets>();
  return {
    async results(input) {
      const parsed = jobsResultsQuerySchema.parse(input);
      // D-772: a leading "remote" is the Remote work mode, not a required title word.
      const split = splitLeadingRemoteQuery(parsed);
      let query = split.query;
      let splitValues: { splitQuery?: string; splitWorkMode?: "remote" | "hybrid" | "onsite"; splitLocation?: string; splitPlaceOnly?: true; splitBareJobQuery?: true; splitEmploymentType?: JobsResultsEmploymentType; splitLevel?: JobLevel } = split;
      // D-798: "remote in india", "remote jobs in india" — the gazetteer confirms the place after a
      // leading remote phrase; "remote in sales" keeps today's D-772 title search.
      if (split.splitLocation) {
        let confirmed: string | null = null;
        try {
          const candidate = await splitTrailingLocation(parsed.q);
          if (candidate) {
            const leadingPlace = foldLocation(split.splitLocation);
            const trailingPlace = foldLocation(candidate.location);
            // D-837: "in the <place>" uses one connector in both splitters. The trailing splitter also keeps
            // a gazetteer name that starts with "The" ("the netherlands", "the hague"), which the shared
            // leading phrase strips: accept that spelling and carry it through the answer.
            if (trailingPlace === leadingPlace) confirmed = split.splitLocation;
            else if (trailingPlace === `the ${leadingPlace}`) confirmed = candidate.location;
          }
        } catch { confirmed = null; }
        if (confirmed) {
          if (confirmed !== split.splitLocation) {
            query = jobsResultsQuerySchema.parse({ ...query, location: confirmed });
            splitValues = { ...splitValues, splitLocation: confirmed };
          }
        } else {
          if (split.splitWorkMode === "remote") {
            const leading = splitLeadingRemote(parsed.q);
            if (leading) {
              const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = parsed;
              query = jobsResultsQuerySchema.parse({ ...rest, location: undefined, q: leading.query, workMode: "remote" });
              splitValues = { splitQuery: leading.query, splitWorkMode: "remote" };
            }
          } else if (split.splitWorkMode === "hybrid" || split.splitWorkMode === "onsite") {
            // D-811: "hybrid in sales" — the word after the phrase is not a known place, so it stays a title search in that work mode.
            const phrase = splitWorkModePhrase(parsed.q);
            if (phrase) {
              const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = parsed;
              query = jobsResultsQuerySchema.parse({ ...rest, location: undefined, q: phrase.query, workMode: phrase.mode });
              splitValues = { splitQuery: phrase.query, splitWorkMode: phrase.mode };
            }
          }
        }
      }
      // D-798: "remote india", "remote jobs india", "remote work in india" — a trailing place after a
      // bare remote phrase is the Location filter, with no title words.
      if (split.splitWorkMode && split.splitQuery && !split.splitLocation && query.q) {
        try {
          const candidate = await splitTrailingLocation(parsed.q);
          if (candidate && isBareWorkModePhrase(candidate.query) === split.splitWorkMode) {
            const place = typedSplitPlace(parsed.q, candidate.location);
            query = jobsResultsQuerySchema.parse({ ...query, q: "", location: place });
            splitValues = { splitWorkMode: split.splitWorkMode, splitLocation: place };
          }
        } catch { /* keep today's split */ }
      }
      // D-833: "bengaluru remote jobs", "bengaluru remote engineer" — a place-first remote phrase is
      // the Remote work mode in that place, when no work mode or place was chosen (the connection
      // default locDefault=1 does not count, D-514) and the place is confirmed with the gazetteer.
      if (splitValues.splitWorkMode === undefined && query.workMode === undefined && query.exact !== "1" && query.q
        && ((query.location === undefined && query.loc === undefined) || query.locDefault === "1")) {
        const candidate = placeFirstRemoteQuery(query.q);
        if (candidate) {
          let known = false;
          try { known = await isKnownPlaceName(candidate.place); } catch { known = false; }
          if (known) {
            const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
            if (candidate.query === "") {
              query = jobsResultsQuerySchema.parse({ ...rest, q: "", location: candidate.place, workMode: "remote" });
              splitValues = { splitWorkMode: "remote", splitLocation: candidate.place };
            } else {
              query = jobsResultsQuerySchema.parse({ ...rest, q: candidate.query, location: candidate.place, workMode: "remote" });
              splitValues = { splitQuery: candidate.query, splitWorkMode: "remote", splitLocation: candidate.place };
            }
          }
        }
      }
      // D-915: "jobs in india remote", "engineer in india remote" — an "in <place>" phrase before a
      // trailing remote phrase is the Remote work mode in that place, when no work mode or place was
      // chosen (the connection default locDefault=1 does not count, D-514) and the place is confirmed
      // with the gazetteer.
      if (splitValues.splitWorkMode === undefined && query.workMode === undefined && query.exact !== "1" && query.q
        && ((query.location === undefined && query.loc === undefined) || query.locDefault === "1")) {
        const candidate = inPlaceRemoteQuery(query.q);
        if (candidate) {
          let known = false;
          try { known = await isKnownPlaceName(candidate.place); } catch { known = false; }
          if (known) {
            const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
            if (candidate.query === "") {
              query = jobsResultsQuerySchema.parse({ ...rest, q: "", location: candidate.place, workMode: "remote" });
              splitValues = { splitWorkMode: "remote", splitLocation: candidate.place };
            } else {
              query = jobsResultsQuerySchema.parse({ ...rest, q: candidate.query, location: candidate.place, workMode: "remote" });
              splitValues = { splitQuery: candidate.query, splitWorkMode: "remote", splitLocation: candidate.place };
            }
          }
        }
      }
      // D-957: "engineer remote jobs in india", "software engineer remote jobs in usa" — the role words before
      // a trailing "remote [job-search word]" are the title search in the Remote work mode in the trailing (or
      // "in <place>") place, when no work mode or place was chosen (the connection default locDefault=1 does
      // not count, D-514) and the gazetteer confirms the place.
      if (splitValues.splitWorkMode === undefined && query.workMode === undefined && query.exact !== "1" && query.q
        && ((query.location === undefined && query.loc === undefined) || query.locDefault === "1")) {
        let candidate: { query: string; location: string } | null = null;
        try { candidate = await splitTrailingLocation(query.q); } catch { candidate = null; }
        let roleRemote = candidate ? roleRemotePlaceQuery(candidate.query) : null;
        let place = candidate && roleRemote ? typedSplitPlace(query.q, candidate.location) : null;
        if (candidate && !roleRemote) {
          // D-957: "data analyst remote in india" — the splitter read the "remote in <place>" tail as the
          // place; when the words before "remote" are role words, that tail is the Remote work mode in <place>.
          const inRemote = remoteInPlace(candidate.location);
          const role = inRemote ? roleRemotePlaceQuery(`${candidate.query} remote`) : null;
          let known = false;
          if (inRemote && role) {
            try { known = await isKnownPlaceName(inRemote); } catch { known = false; }
          }
          if (inRemote && role && known) {
            roleRemote = role;
            place = typedSplitPlace(query.q, foldLocation(inRemote));
          }
        }
        if (candidate && roleRemote && place) {
          const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
          query = jobsResultsQuerySchema.parse({ ...rest, q: roleRemote.query, location: place, workMode: "remote" });
          splitValues = { splitQuery: roleRemote.query, splitWorkMode: "remote", splitLocation: place };
        }
      }
      // D-857: "bengaluru hybrid jobs", "bengaluru onsite jobs", "new york hybrid openings" — a place-first
      // hybrid/onsite phrase leaves the place as the title words (D-811); when those words end in a known
      // place, they are the Location filter and the answer is that work mode's jobs there with no title
      // words, exactly as choosing both filters does. A non-place word ("gaming hybrid jobs") keeps today's
      // title search, and a chosen work mode or place (the connection default locDefault=1 does not count,
      // D-514) keeps it too.
      if ((splitValues.splitWorkMode === "hybrid" || splitValues.splitWorkMode === "onsite") && splitValues.splitQuery && !splitValues.splitLocation
        && parsed.exact !== "1" && parsed.workMode === undefined && parsed.q
        && ((parsed.location === undefined && parsed.loc === undefined) || parsed.locDefault === "1")) {
        const candidate = placeFirstWorkModeQuery(parsed.q);
        let known = false;
        if (candidate) {
          try { known = await isKnownPlaceName(candidate.place); } catch { known = false; }
        }
        if (candidate && known) {
          const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = parsed;
          query = jobsResultsQuerySchema.parse({ ...rest, q: "", location: candidate.place, workMode: candidate.mode });
          splitValues = { splitWorkMode: candidate.mode, splitLocation: candidate.place };
        }
      }
      // D-770/D-514 (BUG-2671): a trailing place in the words splits when no place was chosen; the
      // connection's country default (locDefault=1, sent as location or ranked loc, D-1122) is not a
      // chosen place, so an inline place wins.
      // D-815: with no trailing place, a leading place plus role words splits the same way.
      // D-862: a bare multi-word place ("san francisco", "new york", "bay area") is the Location filter
      // with no title words, not a split that leaves "san" as the query.
      let placeCandidate: { query: string; location: string } | null = null;
      let barePlace: string | null = null;
      if (query.q && ((query.location === undefined && query.loc === undefined) || query.locDefault === "1")) {
        if (query.exact !== "1") {
          try { barePlace = await barePlaceQuery(query.q); } catch { barePlace = null; }
        }
        if (!barePlace) {
          try { placeCandidate = await splitTrailingLocation(query.q); } catch { placeCandidate = null; }
          if (!placeCandidate) {
            try { placeCandidate = await splitLeadingLocation(query.q); } catch { placeCandidate = null; }
          }
        }
      }
      // D-966: "london stripe" — a leading known place plus a company name, with no job-search word;
      // the listed-company check inside the snapshot confirms the rest names a listed company exactly.
      let leadingCompanyPlace: { query: string; location: string } | null = null;
      if (query.q && query.exact !== "1" && query.workMode === undefined && ((query.location === undefined && query.loc === undefined) || query.locDefault === "1")
        && !barePlace && !placeCandidate && stripJobSearchWord(query.q) === null) {
        leadingCompanyPlace = await splitLeadingPlaceCompany(query.q);
      }
      // D-979: a whole query that names a discovered company ("goldman sachs", "morgan stanley",
      // "wells fargo", "capital one", "bank of america") stays whole, never split into a place.
      if (placeCandidate && query.exact !== "1" && await companyNameSplitCandidate(query.q, placeCandidate)) {
        try {
          const outcome = await (options.discover ?? discoverCompanies)(query.q);
          if (namesDiscoveredCompany(query.q, outcome.companies)) placeCandidate = null;
        } catch { /* keep today's split */ }
      }
      const now = (options.now ?? (() => new Date()))();
      const database = await (options.database ?? productionDatabase)();
      if (!database) throw new JobExplorerUnavailableError();
      const places = await (options.places ?? loadJobPlaceResolver)();
      return database.readSnapshot(async snapshot => {
        // D-971 (SEARCH-company-remote-role-query): "stripe remote software engineer" — when the words
        // before "remote" name a listed company, the query is that company's jobs in the Remote work
        // mode with the company and role kept in the title search ("stripe software engineer"), not a
        // place reading. A bare "stripe remote jobs" form has no role word and stays with the D-966 path.
        if (splitValues.splitWorkMode === undefined && query.workMode === undefined && query.exact !== "1" && query.q
          && ((query.location === undefined && query.loc === undefined) || query.locDefault === "1")) {
          const candidate = companyFirstRemoteQuery(query.q);
          if (candidate) {
            let listed: { slug: string; name: string }[] = [];
            try { listed = await listedCompanyNames(snapshot); } catch { listed = []; }
            if (listed.length > 0 && namesListedCompanyExactly(listed, candidate.company)) {
              const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
              query = jobsResultsQuerySchema.parse({ ...rest, q: candidate.query, workMode: "remote" });
              splitValues = { splitQuery: candidate.query, splitWorkMode: "remote" };
            }
          }
        }
        // D-896: "jobs in stripe" / "engineer in stripe" — a trailing "in <listed company>" is the company,
        // not a place, when the head is a company-search or role phrase and the tail is not a real place (or
        // is only a place alias). The existing "at" readers answer the rewritten form. The place splitter
        // already ran on the raw words, so a split it found for this tail is dropped: the company wins.
        if (query.q && query.exact !== "1") {
          const placeForTail = (tail: string): { query: string; location: string } | null => {
            if (!placeCandidate) return null;
            const tailFolded = foldLocation(tail);
            const locationFolded = foldLocation(placeCandidate.location);
            if (tailFolded !== locationFolded && tailFolded !== `the ${locationFolded}`) return null;
            return placeCandidate;
          };
          const inCompany = await inCompanyAtQuery(query.q, {
            isListedCompany: tail => listedCompanyNameEquals(snapshot, tail),
            isKnownPlace: async tail => placeForTail(tail) !== null || await isKnownPlaceName(tail),
            isPlaceAliasOnly: async tail => isPlaceAliasOnly((placeForTail(tail) ?? { location: foldLocation(tail) }).location),
          });
          if (inCompany) {
            query = jobsResultsQuerySchema.parse({ ...query, q: inCompany });
            placeCandidate = null;
            barePlace = null;
          }
        }
        // SEARCH-place-typo-query (D-960): a corrected place split never replaces a listed company name
        // ("engineer at apple", "apple engineer"); the typed word is the one the correction replaced.
        // An "in <word>" tail was already checked by inCompanyAtQuery above.
        if (placeCandidate && query.q && query.exact !== "1") {
          const typed = correctedSplitWord(query.q, placeCandidate);
          if (typed && !correctedAfterIn(query.q, typed) && await listedCompanyNameEquals(snapshot, typed)) placeCandidate = null;
        }
        const applyPlaceOnly = (only: { place: string; remote: boolean }): void => {
          const { location: _location, loc: _loc, locDefault: _locDefault, ...rest } = query;
          // D-897: a place-only split has no title words to search, so drop any splitQuery the phrase read.
          const { splitQuery: _splitQuery, ...placeSplit } = splitValues;
          if (only.remote) {
            query = jobsResultsQuerySchema.parse({ ...rest, q: "", workMode: "remote" });
            splitValues = { ...placeSplit, splitPlaceOnly: true, splitWorkMode: "remote" };
          } else {
            query = jobsResultsQuerySchema.parse({ ...rest, q: "", location: only.place });
            splitValues = { ...placeSplit, splitPlaceOnly: true, splitLocation: only.place };
          }
        };
        const wholeCompany = async (): Promise<boolean> => rows(z.strictObject({ id: z.number() }), await snapshot.execute(sql
          `SELECT c.id AS id FROM companies c WHERE c.status = 'listed' AND LOWER(TRIM(c.name)) = ${query.q.trim().toLowerCase().replace(/\s+/g, " ")} LIMIT 1`)).length > 0;
        // D-868: "sofi engineer", "engineer at sofi", "engineer in sofi" — a company name that is also a
        // place alias is the company, not a place, when a role word sits beside it. "engineer in phoenix"
        // stays the city.
        if (placeCandidate && query.q && query.exact !== "1" && await companyPlaceAliasWins(snapshot, query.q, placeCandidate)) {
          query = jobsResultsQuerySchema.parse({ ...query, q: companyPlaceQuery(query.q, placeCandidate) });
          placeCandidate = null;
        }
        // D-843/D-870: "jobs at sofi", "careers at snyk", "jobs for google", "work at google" — a company
        // name that is also a place alias is the company, not a place, when the query starts with a
        // company-search phrase and the rest names a listed company.
        let companySearchWordWins = false;
        if (placeCandidate && query.q && query.exact !== "1") {
          if (hasLeadingCompanySearchPhrase(query.q)) {
            companySearchWordWins = (await resolveCompanySearchWordQuery(snapshot, query)).q !== query.q;
          }
        }
        if (barePlace) {
          // D-862: the whole query is a place; a listed company whose own name is the whole query stays whole.
          const place = typedSplitPlace(query.q, barePlace);
          if (!(await wholeCompany())) applyPlaceOnly({ place, remote: false });
        } else if (placeCandidate && !companySearchWordWins) {
          // A company whose own name is the whole query ("Acme London") stays whole, never split (D-770).
          const place = typedSplitPlace(query.q, placeCandidate.location);
          const only = placeOnlyJobQuery(query.q, place);
          const placeOnlyAllowed = only !== null && !(only.remote && query.workMode !== undefined);
          if (!(await wholeCompany())) {
            if (placeOnlyAllowed && query.exact !== "1") applyPlaceOnly(only);
            else {
              const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
              query = jobsResultsQuerySchema.parse({ ...rest, q: placeCandidate.query, location: place });
              splitValues = { ...splitValues, splitQuery: placeCandidate.query, splitLocation: place };
            }
          }
        }
        // D-955: "jobs", "vacancies", "open positions" — a bare job-search phrase is the unfiltered jobs
        // list (the same read as an empty q, keeping every chosen filter), unless a listed company's own
        // name is the whole query ("Jobs", "Careers").
        if (query.q && query.exact !== "1" && isBareJobSearchQuery(query.q) && !(await wholeCompany())) {
          query = jobsResultsQuerySchema.parse({ ...query, q: "" });
          splitValues = { ...splitValues, splitBareJobQuery: true };
        }
        // D-783: "engineer jobs", "data analyst roles" — strip a job-search word when the whole query and
        // the kept words name no listed company (a company's own name is never stripped); exact=1 searches
        // the typed words, and "Remote roles"/"remote jobs" stay for the leading-remote split.
        // D-795: when the kept phrase is a place ("bengaluru jobs", "london openings"), answer that place's
        // jobs instead; the same listed-company read keeps "google careers" and "stripe careers" whole.
        if (query.q && query.exact !== "1") {
          const stripped = stripJobSearchWord(query.q);
          const kept = stripped?.query.trim() ?? "";
          if (stripped && kept.toLowerCase() !== "remote") {
            const listed = rows(listedCompanyNameRow, await snapshot.execute(sql`
              SELECT c.slug AS slug, c.name AS name FROM companies c WHERE c.status = 'listed' ORDER BY c.sortOrder ASC, c.id ASC`));
            if (!namesListedCompany(listed, query.q) && !namesListedCompanyExactly(listed, kept)
              && !jobWordInListedCompanyName(listed, kept, stripped.words)) {
              const leading = leadingPlaceCandidate(query.q);
              let leadingPlace: string | null = null;
              if (leading && leading.toLowerCase() === kept.toLowerCase() && !placeCandidate) {
                try {
                  const probe = await splitTrailingLocation(`jobs ${leading}`);
                  if (probe && foldLocation(probe.location) === foldLocation(leading) && foldLocation(probe.query) === "jobs") leadingPlace = leading;
                } catch { leadingPlace = null; }
              }
              const only = leadingPlace ? placeOnlyJobQuery(query.q, leadingPlace) : null;
              if (only && !(only.remote && query.workMode !== undefined)) applyPlaceOnly(only);
              else {
                // D-845: after the job-search word is stripped, re-read the kept words for a leading remote
                // phrase or a trailing place (an explicit work mode or chosen place still wins, D-514).
                const keptQuery = jobsResultsQuerySchema.parse({ ...query, q: kept });
                const remoteKept = splitLeadingRemoteQuery(keptQuery);
                let keptPlace: { query: string; location: string } | null = null;
                let keptCompanyPlace: { query: string; location: string } | null = null;
                if (remoteKept.splitWorkMode !== "remote" && query.workMode === undefined && ((query.location === undefined && query.loc === undefined) || query.locDefault === "1")) {
                  const isCompanyName = (word: string) => listedCompanyNameEquals(snapshot, word);
                  try { keptPlace = await splitTrailingLocation(kept, undefined, { isCompanyName }); } catch { keptPlace = null; }
                  // D-966: "<company> <place>" ("stripe london jobs") or "<place> <company>"
                  // ("london stripe jobs", "london google jobs") is the company's jobs in that place.
                  if (keptPlace && listed.length > 0 && namesListedCompanyExactly(listed, keptPlace.query)) {
                    keptCompanyPlace = keptPlace;
                  } else {
                    const leadingCompany = await splitLeadingPlaceCompany(kept, isCompanyName);
                    if (leadingCompany && listed.length > 0 && namesListedCompanyExactly(listed, leadingCompany.query)) keptCompanyPlace = leadingCompany;
                  }
                }
                if (remoteKept.splitWorkMode === "remote") {
                  query = remoteKept.query;
                  splitValues = {
                    ...splitValues,
                    ...(remoteKept.splitQuery === undefined ? {} : { splitQuery: remoteKept.splitQuery }),
                    splitWorkMode: remoteKept.splitWorkMode,
                    ...(remoteKept.splitLocation === undefined ? {} : { splitLocation: remoteKept.splitLocation }),
                  };
                } else if (keptCompanyPlace) {
                  const place = typedSplitPlace(kept, keptCompanyPlace.location);
                  const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
                  query = jobsResultsQuerySchema.parse({ ...rest, q: keptCompanyPlace.query, location: place });
                  splitValues = { ...splitValues, splitQuery: keptCompanyPlace.query, splitLocation: place };
                } else if (keptPlace && listed.length > 0 && !namesListedCompany(listed, keptPlace.query)) {
                  const place = typedSplitPlace(kept, keptPlace.location);
                  const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
                  query = jobsResultsQuerySchema.parse({ ...rest, q: keptPlace.query, location: place });
                  splitValues = { ...splitValues, splitQuery: keptPlace.query, splitLocation: place };
                } else {
                  query = jobsResultsQuerySchema.parse({ ...query, q: stripped.query });
                  splitValues = { ...splitValues, splitQuery: stripped.query };
                }
              }
            }
          }
        }
        // D-966: "london stripe" — a leading known place plus a listed company exactly, without a
        // job-search word; the company stays the query and the place becomes the Location filter.
        if (leadingCompanyPlace && query.q && query.exact !== "1") {
          const typed = correctedSplitWord(query.q, leadingCompanyPlace);
          if (typed && await listedCompanyNameEquals(snapshot, typed)) leadingCompanyPlace = null;
        }
        if (leadingCompanyPlace && query.q && query.exact !== "1") {
          const listed = rows(listedCompanyNameRow, await snapshot.execute(sql`
            SELECT c.slug AS slug, c.name AS name FROM companies c WHERE c.status = 'listed' ORDER BY c.sortOrder ASC, c.id ASC`));
          const wholeCompanyName = listed.some(company => normalizeCompanyName(company.name) === normalizeCompanyName(query.q));
          if (!wholeCompanyName && namesListedCompanyExactly(listed, leadingCompanyPlace.query)) {
            const place = typedSplitPlace(query.q, leadingCompanyPlace.location);
            const { locDefault: _locDefault, location: _location, loc: _loc, ...rest } = query;
            query = jobsResultsQuerySchema.parse({ ...rest, q: leadingCompanyPlace.query, location: place });
            splitValues = { ...splitValues, splitQuery: leadingCompanyPlace.query, splitLocation: place };
          }
        }
        // D-812: "full time", "full-time", "contract jobs", "internship", "temporary" — a bare
        // employment-type phrase is the employment-type filter with no title words; an explicit
        // employmentType or exact=1 wins, and the phrase keeps any place split applied above.
        if (query.q && query.exact !== "1" && query.employmentType === undefined) {
          const employment = splitEmploymentTypeQuery(query.q);
          if (employment) {
            query = jobsResultsQuerySchema.parse({ ...query, q: "", employmentType: employment.employmentType });
            const { splitQuery: _splitQuery, ...restSplit } = splitValues;
            splitValues = { ...restSplit, splitEmploymentType: employment.employmentType };
          }
        }
        // D-892: "fresher engineer", "entry level jobs", "junior engineer", "mid level engineer" — a
        // career-stage phrase is the job-level filter with the remaining words as the title search; an
        // explicit level or exact=1 wins, and the phrase keeps any place split applied above.
        if (query.q && query.exact !== "1" && query.level === undefined) {
          const stage = splitCareerStageQuery(query.q);
          if (stage) {
            query = jobsResultsQuerySchema.parse({ ...query, q: stage.query, level: stage.level });
            const { splitQuery: _splitQuery, ...restSplit } = splitValues;
            splitValues = {
              ...restSplit,
              ...(stage.query ? { splitQuery: stage.query } : {}),
              splitLevel: stage.level,
            };
          }
        }
        const response = await readJobResults(snapshot, query, now, places, facetCache, splitValues);
        // D-773: only a query that names no company, finds no jobs and did not ask for the typed words
        // exactly is a typo candidate; a clear correction re-runs the search as that company.
        // D-835: a mixed company-and-role query forgives only its company words, keeping the role words.
        // SEARCH-role-typos: a clearly misspelled role word is forgiven the same way.
        // SEARCH-manger-typo: a clear role-word typo is also forgiven over a literal answer that is far
        // smaller than the corrected one ("sales manger" matches two typo'd titles; "sales manager" 829).
        if (query.exact === "1" || !query.q.trim()) return response;
        const looseRoleTypo = response.total > 0 && hasLooseLiteralRoleTypo(query.q);
        if (response.total > 0 && !looseRoleTypo) return response;
        const corrected = await correctedTypoQuery(snapshot, query.q);
        if (!corrected) {
          // SEARCH-role-typos: a role-word typo the place splitter read as a place ("product manger" ->
          // splitQuery "product", splitLocation "manger") is corrected on the typed words, dropping that split.
          if (query.q !== parsed.q) {
            const roleCorrected = await correctedTypoQuery(snapshot, parsed.q);
            if (roleCorrected) {
              const correctedQuery = jobsResultsQuerySchema.parse({ ...parsed, q: roleCorrected, exact: undefined });
              const correctedResponse = await readJobResults(snapshot, correctedQuery, now, places, facetCache);
              return jobsResultsResponseSchema.parse({ ...correctedResponse, correctedQuery: roleCorrected });
            }
          }
          return response;
        }
        const correctedQuery = jobsResultsQuerySchema.parse({ ...query, q: corrected, exact: undefined });
        const correctedResponse = await readJobResults(snapshot, correctedQuery, now, places, facetCache);
        // SEARCH-manger-typo: keep the literal answer unless the corrected role actually finds more jobs.
        if (response.total > 0 && correctedResponse.total <= response.total) return response;
        return jobsResultsResponseSchema.parse({
          ...correctedResponse,
          ...(splitValues.splitWorkMode === undefined ? {} : { splitWorkMode: splitValues.splitWorkMode }),
          ...(splitValues.splitQuery === undefined ? {} : { splitQuery: splitValues.splitQuery }),
          ...(splitValues.splitLocation === undefined ? {} : { splitLocation: splitValues.splitLocation }),
          ...(splitValues.splitEmploymentType === undefined ? {} : { splitEmploymentType: splitValues.splitEmploymentType }),
          correctedQuery: corrected,
        });

      });
    },

    async job(input) {
      const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).parse(input);
      const database = await (options.database ?? productionDatabase)();
      if (!database) throw new JobExplorerUnavailableError();
      return database.readSnapshot(async snapshot => {
        const found = rows(pageRow, await snapshot.execute(buildJobByIdQuery(id)));
        const row = found[0];
        if (!row) return null;
        const { companyId, ...job } = row;
        const present = await snapshot.presentCompanyIds([companyId]);
        return jobsResultsJobSchema.parse({ ...job, referrerPresence: present.has(companyId) ? "present" : "none" });
      });
    },

    async sitemapPage(input) {
      const page = z.number().int().nonnegative().parse(input);
      const now = (options.now ?? (() => new Date()))();
      const database = await (options.database ?? productionDatabase)();
      if (!database) throw new JobExplorerUnavailableError();
      const query = jobsResultsQuerySchema.parse({ q: "" });
      return database.readSnapshot(async snapshot => {
        const totals = rows(totalRow, await snapshot.execute(sql`SELECT COUNT(*) AS total ${source} WHERE ${predicates(query, now)}`));
        if (totals.length !== 1 || !totals[0]) throw new Error("Invalid sitemap total");
        // JOBS-sitemap-split (D-60000): the true eligible total, not capped here; the sitemap route
        // splits it across child files that each hold at most JOB_SITEMAP_MAX_URLS URLs.
        const total = totals[0].total;
        const offset = page * JOB_SITEMAP_PAGE_SIZE;
        if (offset >= total) return { total, jobs: [] };
        const jobs = rows(sitemapRow, await snapshot.execute(sql`SELECT j.id AS id, j.publishedAt AS lastmod ${source}
          WHERE ${predicates(query, now)}
          ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC
          LIMIT ${JOB_SITEMAP_PAGE_SIZE} OFFSET ${offset}`));
        if (new Set(jobs.map(job => job.id)).size !== jobs.length) throw new Error("Duplicate sitemap job");
        return { total, jobs };
      });
    },

    async sitemapSlice(inputOffset, inputLimit) {
      const offset = z.number().int().nonnegative().parse(inputOffset);
      const limit = z.number().int().positive().max(JOB_SITEMAP_MAX_URLS).parse(inputLimit);
      const now = (options.now ?? (() => new Date()))();
      const database = await (options.database ?? productionDatabase)();
      if (!database) throw new JobExplorerUnavailableError();
      const query = jobsResultsQuerySchema.parse({ q: "" });
      return database.readSnapshot(async snapshot => {
        const totals = rows(totalRow, await snapshot.execute(sql`SELECT COUNT(*) AS total ${source} WHERE ${predicates(query, now)}`));
        if (totals.length !== 1 || !totals[0]) throw new Error("Invalid sitemap total");
        const total = totals[0].total;
        if (offset >= total) return { total, jobs: [] };
        const jobs = rows(sitemapSliceRow, await snapshot.execute(sql`SELECT j.id AS id, j.title AS title, j.publishedAt AS lastmod ${source}
          WHERE ${predicates(query, now)}
          ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC
          LIMIT ${limit} OFFSET ${offset}`));
        if (new Set(jobs.map(job => job.id)).size !== jobs.length) throw new Error("Duplicate sitemap job");
        return { total, jobs };
      });
    },
  };
}

/** Only the existing connection is used. All reads, including page-only presence, share its snapshot. */
async function productionDatabase(): Promise<JobExplorerDatabase | null> {
  const db = await getDb();
  if (!db) return null;
  return {
    readSnapshot: read => db.transaction(async tx => {
      const presentIdsFor = async (ids?: readonly number[]): Promise<Set<number>> => {
        const domains = ids
          ? await tx.select({ companyId: companyDomains.companyId, domain: companyDomains.domain, isPrimary: companyDomains.isPrimary })
            .from(companyDomains).where(inArray(companyDomains.companyId, [...ids]))
          : await tx.select({ companyId: companyDomains.companyId, domain: companyDomains.domain, isPrimary: companyDomains.isPrimary })
            .from(companyDomains);
        const names = Array.from(new Set(domains.map(row => row.domain.trim().toLowerCase())));
        if (!names.length) return new Set<number>();
        // Same candidate predicate as drizzleCompanySource, without its unbounded directory reads.
        const candidates = await tx.select({ userId: profiles.userId, accountType: profiles.accountType,
          workEmailDomain: profiles.workEmailDomain, workEmailVerifiedAt: profiles.workEmailVerifiedAt,
          paused: profiles.paused, referralCapacity: profiles.referralCapacity,
          userSuspended: users.suspended, personSuspended: canonicalPeople.suspended })
          .from(profiles).innerJoin(users, eq(users.id, profiles.userId))
          .leftJoin(canonicalPeople, eq(canonicalPeople.id, users.canonicalPersonId))
          .where(and(eq(profiles.accountType, "referrer"), isNotNull(profiles.workEmailVerifiedAt), inArray(profiles.workEmailDomain, names)));
        return computePresentCompanyIds(domains, candidates);
      };
      const snapshot: JobExplorerSnapshot = {
        execute: statement => tx.execute(statement),
        presentCompanyIds: async ids => (ids.length ? presentIdsFor(ids) : new Set<number>()),
        presentCompanyIdsAll: () => presentIdsFor(),
        // JOBS-results-round-trips (31 Dec 2026): production answers the five aggregate sets from one
        // statement, inside the same repeatable-read snapshot the separate reads used.
        executeAggregates: statement => readCombinedAggregates(snapshot, statement),
      };
      return read(snapshot);
    }, JOB_EXPLORER_SNAPSHOT_CONFIG),
  };
}
