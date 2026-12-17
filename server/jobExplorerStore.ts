// Read-only catalog projection. No discovery, provider, refresh, saved-role or billing path.
import { and, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { canonicalPeople, companyDomains, profiles, users } from "../drizzle/schema";
import {
  JOBS_RESULTS_EMPLOYMENT_TYPES, JOBS_RESULTS_MAX_OFFSET, JOBS_RESULTS_PAGE_SIZE, JOBS_RESULTS_POSTED,
  jobsResultsJobSchema, jobsResultsPostedSalarySchema, jobsResultsQuerySchema, jobsResultsResponseSchema,
  jobsResultsSalaryPeriodSchema,
  type JobsResultsFacets, type JobsResultsJob, type JobsResultsQuery, type JobsResultsResponse,
} from "../shared/jobsResults";
import { buildJobTitleTermGroups, buildPhraseCollapsedGroups } from "../shared/jobTitleTerms";
import { buildTitleFulltext } from "./jobTitleFulltext";
import { computePresentCompanyIds } from "./companyDirectory";
import { getDb, likeSearchPattern } from "./db";
import { jobPlaceFacets } from "./jobPlaceFacets";
import { jobPlaceFilter } from "./jobPlaceFilter";
import { loadJobPlaceResolver, type JobPlaceResolver } from "./jobPlaces";

export class JobExplorerUnavailableError extends Error {
  constructor() { super("Job search is unavailable right now"); this.name = "JobExplorerUnavailableError"; }
}

/** The adapter supplies raw mysql2 tuples; Zod validates every row before use. */
export interface JobExplorerSnapshot {
  execute(statement: SQL): Promise<object>;
  presentCompanyIds(companyIds: readonly number[]): Promise<ReadonlySet<number>>;
  /** Every company with the existing present referrer-presence verdict (JOBS-filters-more), read in this snapshot. */
  presentCompanyIdsAll(): Promise<ReadonlySet<number>>;
}
export interface JobExplorerDatabase {
  readSnapshot<T>(read: (snapshot: JobExplorerSnapshot) => Promise<T>): Promise<T>;
}
/** One sitemap read covers 10,000 job ids; the cap keeps a single sitemap file inside the 50,000-URL limit. */
export const JOB_SITEMAP_PAGE_SIZE = 10_000;
export const JOB_SITEMAP_MAX_URLS = 50_000;

export interface JobSitemapPage {
  total: number;
  jobs: Array<{ id: number; lastmod: string | null }>;
}

export interface JobExplorerStore {
  results(query: JobsResultsQuery): Promise<JobsResultsResponse>;
  /** One eligible open job by id, or null when it is closed, unlisted or unverified. */
  job(id: number): Promise<JobsResultsJob | null>;
  /** A slice of every eligible open job id, newest first, for the sitemap. */
  sitemapPage(page: number): Promise<JobSitemapPage>;
}
export interface JobExplorerStoreOptions {
  database?: () => Promise<JobExplorerDatabase | null>;
  now?: () => Date;
  /** The place resolver behind the location filter and its facet (bundled gazetteer by default). */
  places?: () => Promise<JobPlaceResolver>;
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

type CachedFacets = { at: number; total: number; facets: JobsResultsFacets; locationFilter: SQL | undefined; presentIds?: ReadonlySet<number> };

/** Cache key: every filter that changes the aggregates, with the company set order-normalized. */
function facetCacheKey(query: JobsResultsQuery): string {
  return JSON.stringify([
    query.q, query.location ?? null, [...(query.company ?? [])].sort(), query.workMode ?? null,
    query.level ?? null, query.function ?? null, query.posted ?? null,
    query.employmentType ?? null, query.postedSalary ?? null, query.referrer ?? null, query.industry ?? null,
  ]);
}

type Dimension = keyof JobsResultsFacets;
export interface JobExplorerQueries { total: SQL; facets: Record<Dimension, SQL>; page: SQL }

const source = sql`FROM catalogJobs j
  INNER JOIN companies c ON c.id = j.companyId
  INNER JOIN companyJobSources s ON s.id = j.sourceId AND s.companyId = j.companyId`;
const cutoff = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);
const recent = (now: Date, days: number) => sql`j.publishedAt IS NOT NULL AND j.publishedAt >= ${cutoff(now, days)} AND j.publishedAt <= ${now}`;

function titleExpandedGroupsSql(rawQuery: string): SQL | undefined {
  if (/[%_'\\;]/.test(rawQuery) || /--/.test(rawQuery)) return undefined;
  const groups = buildJobTitleTermGroups(rawQuery);
  const needsExpansion = groups.length > 1 || (groups.length === 1 && (groups[0]!.length > 1 || groups[0]![0] !== rawQuery.trim().toLowerCase()));
  if (!needsExpansion) return undefined;
  const renderGroups = (gList: string[][]) => sql`(${sql.join(
    gList.map(group => sql`(${sql.join(group.map(term => sql`j.title LIKE ${likeSearchPattern(term)}`), sql` OR `)})`),
    sql` AND `,
  )})`;
  const everyWordInTitle = renderGroups(groups);
  const collapsed = buildPhraseCollapsedGroups(rawQuery);
  return collapsed ? sql`(${everyWordInTitle} OR ${renderGroups(collapsed)})` : everyWordInTitle;
}

function titleSearchPredicate(rawQuery: string): SQL {
  // JOBS-search-scale (section 4.4): MATCH ... AGAINST in boolean mode over the P0-title-search terms and
  // synonyms on the FULLTEXT index; LIKE is the fallback only for the queries the minimum word length drops.
  const fulltext = buildTitleFulltext(rawQuery);
  if (fulltext.mode === "fulltext") {
    return sql`MATCH(j.title) AGAINST (${fulltext.booleanQuery} IN BOOLEAN MODE)`;
  }
  const pattern = likeSearchPattern(rawQuery);
  const expanded = titleExpandedGroupsSql(rawQuery);
  if (!expanded) {
    return sql`(j.title LIKE ${pattern} OR j.snippet LIKE ${pattern} OR c.name LIKE ${pattern} OR j.locations LIKE ${pattern})`;
  }
  return sql`(j.title LIKE ${pattern} OR j.snippet LIKE ${pattern} OR c.name LIKE ${pattern} OR j.locations LIKE ${pattern} OR ${expanded})`;
}

function pageOrderBy(query: JobsResultsQuery): SQL {
  const newestOrder = sql`j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC`;
  const trimmed = query.q.trim();
  if (query.sort !== "relevant" || !trimmed) return newestOrder;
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

/** Jobs at companies whose existing referrer-presence verdict is "present"; empty never matches. */
const presentCompanies = (ids?: ReadonlySet<number>): SQL => {
  if (!ids || ids.size === 0) return sql`FALSE`;
  return sql`c.id IN (${sql.join(Array.from(ids).map(id => sql`${id}`), sql`, `)})`;
};
const hasPostedSalary = sql`(j.salaryMin IS NOT NULL OR j.salaryMax IS NOT NULL)`;

function predicates(query: JobsResultsQuery, now: Date, except?: Dimension, locationFilter?: SQL, presentIds?: ReadonlySet<number>): SQL {
  const clauses: SQL[] = [sql`j.closedAt IS NULL`, sql`s.status = 'verified'`, sql`c.status = 'listed'`];
  if (query.q) {
    clauses.push(titleSearchPredicate(query.q));
  }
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
  return sql.join(clauses, sql` AND `);
}

/** All aggregates scan eligible matches, never a limited search candidate set or page. */
export function buildJobExplorerQueries(input: JobsResultsQuery, now: Date, locationFilter?: SQL, presentIds?: ReadonlySet<number>): JobExplorerQueries {
  const query = jobsResultsQuerySchema.parse(input);
  z.date().parse(now);
  const where = predicates(query, now, undefined, locationFilter, presentIds);
  const grouped = (column: SQL, dimension: Dimension, extra = sql``) => sql`
    SELECT ${column} AS value, COUNT(DISTINCT j.id) AS count ${source}
    WHERE ${predicates(query, now, dimension, locationFilter, presentIds)} ${extra} GROUP BY ${column}`;
  return {
    total: sql`SELECT COUNT(*) AS total ${source} WHERE ${where}`,
    facets: {
      // Each distinct stored location list once (FIRSTVISIT-location-facets): the resolver groups them by place.
      // Hashing the whole TEXT keeps lists apart that a prefix sort would merge.
      locations: sql`SELECT ANY_VALUE(j.locations) AS locations, j.workMode AS workMode, COUNT(DISTINCT j.id) AS count ${source}
        WHERE ${predicates(query, now, "locations", locationFilter, presentIds)} GROUP BY SHA2(j.locations, 256), j.workMode`,
      companies: sql`SELECT c.slug AS slug, c.name AS name, COUNT(DISTINCT j.id) AS count ${source}
        WHERE ${predicates(query, now, "companies", locationFilter, presentIds)}
        GROUP BY c.id, c.slug, c.name ORDER BY count DESC, c.name ASC`,
      workModes: grouped(sql`j.workMode`, "workModes"),
      levels: grouped(sql`CAST(j.level AS CHAR)`, "levels"),
      functions: grouped(sql`j.jobFunction`, "functions", sql`AND j.jobFunction IS NOT NULL`),
      posted: sql.join(Object.entries(JOBS_RESULTS_POSTED).map(([window, days]) => sql`
        SELECT ${window} AS value, COUNT(DISTINCT j.id) AS count ${source}
        WHERE ${predicates(query, now, "posted", locationFilter, presentIds)} AND ${recent(now, days)}`), sql` UNION ALL `),
      employmentTypes: grouped(sql`j.employmentType`, "employmentTypes", sql`AND j.employmentType IS NOT NULL AND j.employmentType <> 'unknown'`),
      postedSalary: sql`SELECT 'posted' AS value, COUNT(DISTINCT j.id) AS count ${source}
        WHERE ${predicates(query, now, "postedSalary", locationFilter, presentIds)} AND ${hasPostedSalary}`,
      referrer: sql`SELECT 'verified' AS value, COUNT(DISTINCT j.id) AS count ${source}
        WHERE ${predicates(query, now, "referrer", locationFilter, presentIds)} AND ${presentCompanies(presentIds)}`,
      industries: sql`SELECT c.industry AS value, COUNT(DISTINCT j.id) AS count ${source}
        WHERE ${predicates(query, now, "industries", locationFilter, presentIds)} AND c.industry <> ''
        GROUP BY c.industry ORDER BY count DESC, c.industry ASC`,
    },
    page: sql`SELECT ${jobColumns} ${source} WHERE ${where}
      ORDER BY ${pageOrderBy(query)} LIMIT ${JOBS_RESULTS_PAGE_SIZE} OFFSET ${query.offset}`,
  };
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
const locationFacetRow = z.strictObject({ locations: storedLocations.pipe(z.array(z.string())), workMode: z.string(), count });
const salaryAmount = z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)])
  .pipe(z.number().int().nonnegative().max(2_147_483_647)).nullable();
const storedEmploymentType = z.enum([...JOBS_RESULTS_EMPLOYMENT_TYPES, "unknown"]).nullable();
const pageRow = jobsResultsJobSchema.omit({ referrerPresence: true, employmentType: true, postedSalary: true }).extend({
  companyId: z.number().int().positive(),
  locations: storedLocations.pipe(jobsResultsJobSchema.shape.locations),
  // Raw Drizzle execute() preserves MySQL TIMESTAMP strings rather than mapping Dates.
  // Parse that exact UTC storage format at this boundary; malformed dates still fail closed.
  publishedAt: z.union([
    z.date().transform(date => date.toISOString()),
    z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/)
      .transform(value => `${value.replace(" ", "T")}Z`).pipe(jobsResultsJobSchema.shape.publishedAt.unwrap()),
    jobsResultsJobSchema.shape.publishedAt,
  ]),
  employmentType: storedEmploymentType,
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

function rows<T extends z.ZodType>(schema: T, result: object): z.output<T>[] {
  return z.tuple([z.array(schema), z.array(z.object({}).passthrough())]).parse(result)[0];
}

/** The column list every catalog projection reads; one definition so the page and a single job cannot drift. */
const jobColumns = sql`j.id AS id, j.companyId AS companyId, c.slug AS companySlug, c.name AS companyName,
      j.title AS title, j.locations AS locations, j.workMode AS workMode, j.department AS department,
      j.jobFunction AS jobFunction, j.level AS level, j.applyUrl AS applyUrl, j.snippet AS snippet,
      j.publishedAt AS publishedAt, j.employmentType AS employmentType, j.salaryMin AS salaryMin,
      j.salaryMax AS salaryMax, j.salaryCurrency AS salaryCurrency, j.salaryPeriod AS salaryPeriod`;

export function createJobExplorerStore(options: JobExplorerStoreOptions = {}): JobExplorerStore {
  const facetCache = new Map<string, CachedFacets>();
  return {
    async results(input) {
      const query = jobsResultsQuerySchema.parse(input);
      const now = (options.now ?? (() => new Date()))();
      const database = await (options.database ?? productionDatabase)();
      if (!database) throw new JobExplorerUnavailableError();
      const places = await (options.places ?? loadJobPlaceResolver)();
      const cacheKey = facetCacheKey(query);
      const cached = facetCache.get(cacheKey);
      const cachedAge = cached === undefined ? -1 : now.getTime() - cached.at;
      const cachedFresh = cached !== undefined && cachedAge >= 0 && cachedAge < JOB_EXPLORER_FACET_CACHE_TTL_MS;
      return database.readSnapshot(async snapshot => {
        let aggregates: CachedFacets;
        if (cachedFresh && cached) {
          aggregates = cached;
        } else {
          let locationFilter: SQL | undefined;
          if (query.location) {
            // One vocabulary read in the same snapshot, before counts or pagination.
            // Only q narrows it: each facet must still be able to remove its own filter.
            const vocabulary = rows(z.strictObject({ locations: z.string(), workMode: z.string() }), await snapshot.execute(sql`
              SELECT DISTINCT j.locations AS locations, j.workMode AS workMode ${source}
              WHERE ${predicates(jobsResultsQuerySchema.parse({ q: query.q }), now)}`));
            locationFilter = await jobPlaceFilter(query.location, vocabulary, { locations: sql`j.locations`, workMode: sql`j.workMode` }, places);
          }
          // The referrer facet counts the existing presence verdict; the snapshot is read-only.
          const presentIds = await snapshot.presentCompanyIdsAll();
          const aggregatePlan = buildJobExplorerQueries(query, now, locationFilter, presentIds);
          const totals = rows(totalRow, await snapshot.execute(aggregatePlan.total));
          if (totals.length !== 1 || !totals[0]) throw new Error("Invalid job search total");
          const total = totals[0].total;
          // SQL aggregate buckets, never catalog rows, are assembled in JS.
          const facet = async (statement: SQL) => {
            const values = rows(countRow, await snapshot.execute(statement));
            if (new Set(values.map(row => row.value)).size !== values.length) throw new Error("Duplicate job search facet");
            return Object.fromEntries(values.map(row => [row.value, row.count]));
          };
          const companyFacet = async (statement: SQL) => {
            const values = rows(companyCountRow, await snapshot.execute(statement));
            if (new Set(values.map(row => row.slug)).size !== values.length) throw new Error("Duplicate job search company facet");
            return values;
          };
          const facets: JobsResultsFacets = {
            locations: jobPlaceFacets(rows(locationFacetRow, await snapshot.execute(aggregatePlan.facets.locations)), places),
            companies: await companyFacet(aggregatePlan.facets.companies),
            workModes: await facet(aggregatePlan.facets.workModes),
            levels: await facet(aggregatePlan.facets.levels), functions: await facet(aggregatePlan.facets.functions),
            posted: await facet(aggregatePlan.facets.posted),
            employmentTypes: await facet(aggregatePlan.facets.employmentTypes),
            postedSalary: await facet(aggregatePlan.facets.postedSalary),
            referrer: await facet(aggregatePlan.facets.referrer),
            industries: await facet(aggregatePlan.facets.industries),
          };
          aggregates = { at: now.getTime(), total, facets, locationFilter, presentIds: query.referrer ? presentIds : undefined };
        }
        // A cached aggregate keeps the presence set it was counted with, so total and page always agree.
        const plan = buildJobExplorerQueries(query, now, aggregates.locationFilter, aggregates.presentIds);
        const page = rows(pageRow, await snapshot.execute(plan.page));
        if (page.length > JOBS_RESULTS_PAGE_SIZE || page.length > Math.max(0, aggregates.total - query.offset)) throw new Error("Invalid job search page");
        const ids = Array.from(new Set(page.map(job => job.companyId)));
        const present = ids.length ? await snapshot.presentCompanyIds(ids) : new Set<number>();
        const jobs = page.map(({ companyId, ...job }) => ({ ...job, referrerPresence: present.has(companyId) ? "present" : "none" }));
        const next = query.offset + jobs.length;
        const nextOffset = jobs.length === JOBS_RESULTS_PAGE_SIZE && next < aggregates.total && next <= JOBS_RESULTS_MAX_OFFSET ? next : null;
        const response = jobsResultsResponseSchema.parse({ jobs, total: aggregates.total, facets: aggregates.facets, nextOffset });
        if (!cachedFresh) {
          facetCache.delete(cacheKey);
          facetCache.set(cacheKey, aggregates);
          while (facetCache.size > JOB_EXPLORER_FACET_CACHE_MAX) {
            const oldest = facetCache.keys().next().value;
            if (oldest === undefined) break;
            facetCache.delete(oldest);
          }
        }
        return response;
      });
    },

    async job(input) {
      const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER).parse(input);
      const now = (options.now ?? (() => new Date()))();
      const database = await (options.database ?? productionDatabase)();
      if (!database) throw new JobExplorerUnavailableError();
      const query = jobsResultsQuerySchema.parse({ q: "" });
      return database.readSnapshot(async snapshot => {
        const found = rows(pageRow, await snapshot.execute(sql`SELECT ${jobColumns} ${source}
          WHERE ${predicates(query, now)} AND j.id = ${id} LIMIT 1`));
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
        const total = Math.min(totals[0].total, JOB_SITEMAP_MAX_URLS);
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
      return read({
        execute: statement => tx.execute(statement),
        presentCompanyIds: async ids => (ids.length ? presentIdsFor(ids) : new Set<number>()),
        presentCompanyIdsAll: () => presentIdsFor(),
      });
    }, JOB_EXPLORER_SNAPSHOT_CONFIG),
  };
}
