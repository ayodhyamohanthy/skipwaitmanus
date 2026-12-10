import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, like, lte, sql } from "drizzle-orm";
import type { Express } from "express";
import type { MySql2Database } from "drizzle-orm/mysql2";
import { companySlugSchema, type AdminCompany } from "../shared/companies";
import { jobCatalogProviderSchema } from "../shared/jobCatalog";
import { jobMatchesLocation, locationTerms } from "../shared/jobLocation";
import {
  MEANWHILE_ENABLED,
  SIMILAR_COMPANY_LIMIT,
  SIMILAR_JOB_LIMIT,
  SIMILAR_SOURCE_MAX_AGE_MS,
  similarCompaniesQuerySchema,
  similarCompaniesResponseSchema,
  similarCompanyJobSchema,
  type SimilarCompaniesQuery,
  type SimilarCompaniesResponse,
  type SimilarCompanyJob,
} from "../shared/similarCompanies";
import { catalogJobs, companies, companyJobSources } from "../drizzle/schema";
import { assembleCompanies, computeOpenCompanyIds, computePresentCompanyIds } from "./companyDirectory";
import type { CompanyDirectorySource } from "./companyDirectorySource";
import { resolveCompanySource } from "./companyDirectorySource";
import { getDb, likeSearchPattern } from "./db";
import { captureServerError } from "./sentry";

const WINDOW_MS = 60_000;
const RATE_LIMIT = 60;
const MAX_CLIENTS = 5_000;
const JOB_PAGE_SIZE = 50;
const PROVIDERS = jobCatalogProviderSchema.options;
const TITLE_MARKS = new RegExp("\\p{M}", "gu");
const TITLE_SEPARATORS = new RegExp("[^\\p{L}\\p{N}]+", "gu");

export type SimilarCompanyJobCandidate = {
  id: number;
  companyId: number;
  sourceId: number;
  sourceCompanyId: number;
  title: string;
  locations: string | readonly string[];
  applyUrl: string;
  closedAt: Date | null;
  sourceStatus: string;
  sourceProvider: string;
  sourceFetchedAt: Date | null;
};

export type SimilarCompanyJobsPageInput = {
  companyId: number;
  afterId: number | null;
  limit: number;
  now: Date;
  titleTokens: readonly string[];
  locations: readonly string[];
};

/** A bounded page for one directory company; implementations must keep their job/source company guard. */
export type SimilarCompaniesStore = {
  loadJobsPage(input: SimilarCompanyJobsPageInput): Promise<readonly SimilarCompanyJobCandidate[]>;
};

export type SimilarCompaniesRouteOptions = {
  enabled?: boolean;
  source?: () => Promise<CompanyDirectorySource>;
  store?: SimilarCompaniesStore;
  now?: () => number;
};

type Db = MySql2Database<Record<string, unknown>>;

function titleFold(value: string): string {
  return value.normalize("NFKD").replace(TITLE_MARKS, "").toLowerCase().replace(TITLE_SEPARATORS, " ").trim();
}

function titleTokens(value: string): string[] {
  return titleFold(value).split(/\s+/).filter(Boolean);
}

function titleMatches(title: string, tokens: readonly string[]): boolean {
  const folded = titleFold(title);
  return tokens.every(token => folded.includes(token));
}

function parseLocations(value: string | readonly string[]): readonly string[] | undefined {
  if (typeof value !== "string") return value.length <= 20 && value.every(place => typeof place === "string") ? value : undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) && parsed.length <= 20 && parsed.every((place): place is string => typeof place === "string") ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function escapeRegexTerm(value: string): string {
  return value.split(" ").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[^[:alnum:]]+");
}

function locationPattern(terms: readonly string[]): string {
  return `(^|[^[:alnum:]])(${terms.map(escapeRegexTerm).join("|")})([^[:alnum:]]|$)`;
}

/** Exported so the production SQL adapter can be exercised with an isolated DB. */
export function createDrizzleSimilarCompaniesStore(db: Db): SimilarCompaniesStore {
  return {
    async loadJobsPage(input) {
      const clauses = [
        eq(catalogJobs.companyId, input.companyId),
        eq(companies.status, "listed"),
        eq(companyJobSources.companyId, input.companyId),
        eq(companyJobSources.status, "verified"),
        inArray(companyJobSources.provider, [...PROVIDERS]),
        isNull(catalogJobs.closedAt),
        isNotNull(companyJobSources.lastFetchedAt),
        gte(companyJobSources.lastFetchedAt, new Date(input.now.getTime() - SIMILAR_SOURCE_MAX_AGE_MS)),
        lte(companyJobSources.lastFetchedAt, input.now),
        ...(input.afterId === null ? [] : [gt(catalogJobs.id, input.afterId)]),
        ...input.titleTokens.map(token => like(catalogJobs.title, likeSearchPattern(token))),
        ...(input.locations.length ? [sql`LOWER(${catalogJobs.locations}) REGEXP ${locationPattern(input.locations)}`] : []),
      ];
      const rows = await db.select({
        id: catalogJobs.id,
        companyId: catalogJobs.companyId,
        sourceId: catalogJobs.sourceId,
        sourceCompanyId: companyJobSources.companyId,
        title: catalogJobs.title,
        locations: catalogJobs.locations,
        applyUrl: catalogJobs.applyUrl,
        closedAt: catalogJobs.closedAt,
        sourceStatus: companyJobSources.status,
        sourceProvider: companyJobSources.provider,
        sourceFetchedAt: companyJobSources.lastFetchedAt,
      }).from(catalogJobs)
        .innerJoin(companies, eq(companies.id, catalogJobs.companyId))
        .innerJoin(companyJobSources, and(
          eq(companyJobSources.id, catalogJobs.sourceId),
          eq(companyJobSources.companyId, catalogJobs.companyId),
        ))
        .where(and(...clauses))
        .orderBy(asc(catalogJobs.id))
        .limit(Math.min(Math.max(input.limit, 1), JOB_PAGE_SIZE));
      return rows;
    },
  };
}

const productionStore: SimilarCompaniesStore = {
  async loadJobsPage(input) {
    const db = await getDb();
    if (!db) throw new Error("Database unavailable");
    return createDrizzleSimilarCompaniesStore(db).loadJobsPage(input);
  },
};

function commonFunction(left: readonly string[], right: readonly string[]): boolean {
  const functions = new Set(left.map(value => value.trim().toLowerCase()).filter(Boolean));
  return right.some(value => functions.has(value.trim().toLowerCase()));
}

function relatedCompanies(target: AdminCompany, companies: readonly AdminCompany[]): AdminCompany[] {
  const industry = target.industry.trim().toLowerCase();
  if (!industry) return [];
  return companies.filter(candidate => candidate.id !== target.id
    && candidate.industry.trim().toLowerCase() === industry
    && commonFunction(target.functions, candidate.functions))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug));
}

function eligibleJob(
  row: SimilarCompanyJobCandidate,
  companyId: number,
  query: SimilarCompaniesQuery,
  tokens: readonly string[],
  nowMs: number,
): { job: SimilarCompanyJob; fetchedAt: number } | undefined {
  if (row.companyId !== companyId || row.sourceCompanyId !== companyId || row.sourceId < 1) return undefined;
  if (row.closedAt !== null || row.sourceStatus !== "verified" || !jobCatalogProviderSchema.safeParse(row.sourceProvider).success) return undefined;
  if (!titleMatches(row.title, tokens)) return undefined;
  const fetchedAt = row.sourceFetchedAt?.getTime();
  if (fetchedAt === undefined || !Number.isFinite(fetchedAt) || fetchedAt > nowMs || fetchedAt < nowMs - SIMILAR_SOURCE_MAX_AGE_MS) return undefined;
  const places = parseLocations(row.locations);
  if (!places || (query.loc !== "" && !jobMatchesLocation(places, query.loc))) return undefined;
  const parsed = similarCompanyJobSchema.safeParse({ id: row.id, title: row.title, locations: places, applyUrl: row.applyUrl });
  return parsed.success ? { job: parsed.data, fetchedAt } : undefined;
}

async function jobsForCompany(
  store: SimilarCompaniesStore,
  companyId: number,
  query: SimilarCompaniesQuery,
  now: Date,
): Promise<{ jobs: SimilarCompanyJob[]; syncedAt: string } | undefined> {
  const tokens = titleTokens(query.q);
  const locTerms = query.loc ? locationTerms(query.loc) : [];
  const jobs: SimilarCompanyJob[] = [];
  const seen = new Set<number>();
  let afterId: number | null = null;
  let oldestFetchedAt = Number.POSITIVE_INFINITY;
  while (jobs.length < SIMILAR_JOB_LIMIT) {
    const page = await store.loadJobsPage({ companyId, afterId, limit: JOB_PAGE_SIZE, now, titleTokens: tokens, locations: locTerms });
    if (!page.length) break;
    const ordered = [...page].sort((a, b) => a.id - b.id);
    for (const row of ordered) {
      const candidate = eligibleJob(row, companyId, query, tokens, now.getTime());
      if (!candidate || seen.has(candidate.job.id)) continue;
      seen.add(candidate.job.id);
      jobs.push(candidate.job);
      oldestFetchedAt = Math.min(oldestFetchedAt, candidate.fetchedAt);
      if (jobs.length === SIMILAR_JOB_LIMIT) break;
    }
    const nextId = Math.max(...ordered.map(row => row.id));
    if (nextId <= (afterId ?? 0) || page.length < JOB_PAGE_SIZE) break;
    afterId = nextId;
  }
  return jobs.length ? { jobs, syncedAt: new Date(oldestFetchedAt).toISOString() } : undefined;
}

async function buildSimilarCompanies(
  slug: string,
  query: SimilarCompaniesQuery,
  source: () => Promise<CompanyDirectorySource>,
  store: SimilarCompaniesStore,
  nowMs: number,
): Promise<SimilarCompaniesResponse | undefined> {
  const directory = await source();
  const [records, allDomains] = await Promise.all([directory.loadCompanies(), directory.loadDomains()]);
  const listed = records.filter(record => record.status === "listed");
  const listedIds = new Set(listed.map(record => record.id));
  const domains = allDomains.filter(domain => listedIds.has(domain.companyId));
  const referrers = await directory.loadReferrerCandidates(Array.from(new Set(domains.map(domain => domain.domain.trim().toLowerCase()))));
  const allocated = await directory.loadAllocatedSlotCounts(Array.from(new Set(referrers.map(referrer => referrer.userId))));
  const openIds = computeOpenCompanyIds(domains, referrers, allocated);
  const assembled = assembleCompanies(listed, domains, openIds);
  const target = assembled.find(company => company.slug === slug);
  if (!target) return undefined;
  if (computePresentCompanyIds(domains, referrers).has(target.id)) return similarCompaniesResponseSchema.parse({ companies: [] });
  const now = new Date(nowMs);
  const suggestions = [];
  for (const candidate of relatedCompanies(target, assembled)) {
    if (!openIds.has(candidate.id)) continue;
    const match = await jobsForCompany(store, candidate.id, query, now);
    if (!match) continue;
    suggestions.push({ slug: candidate.slug, name: candidate.name, jobs: match.jobs, syncedAt: match.syncedAt });
    if (suggestions.length === SIMILAR_COMPANY_LIMIT) break;
  }
  return similarCompaniesResponseSchema.parse({ companies: suggestions });
}

export function registerSimilarCompaniesRoutes(app: Express, options: SimilarCompaniesRouteOptions = {}): void {
  const enabled = options.enabled ?? MEANWHILE_ENABLED;
  const source = options.source ?? resolveCompanySource;
  const store = options.store ?? productionStore;
  const now = options.now ?? (() => Date.now());
  const hits = new Map<string, { start: number; count: number }>();
  let calls = 0;

  app.get("/api/companies/:slug/similar", async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (!enabled) return res.status(404).json({ error: "Not found" });
    const slug = companySlugSchema.safeParse(req.params.slug);
    if (!slug.success) return res.status(400).json({ error: "Invalid company link" });
    const parsed = similarCompaniesQuerySchema.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: "Invalid search" });

    const at = now();
    if (++calls % 100 === 0 || hits.size > MAX_CLIENTS) {
      hits.forEach((value, key) => { if (at - value.start >= WINDOW_MS) hits.delete(key); });
      while (hits.size > MAX_CLIENTS) {
        const oldest = hits.keys().next().value;
        if (oldest === undefined) break;
        hits.delete(oldest);
      }
    }
    const key = req.ip || "unknown";
    const hit = hits.get(key);
    if (hit && at - hit.start < WINDOW_MS && hit.count >= RATE_LIMIT) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((hit.start + WINDOW_MS - at) / 1000))));
      return res.status(429).json({ error: "Too many searches. Wait a minute and try again." });
    }
    hits.set(key, !hit || at - hit.start >= WINDOW_MS ? { start: at, count: 1 } : { ...hit, count: hit.count + 1 });

    try {
      const result = await buildSimilarCompanies(slug.data, parsed.data, source, store, now());
      if (!result) return res.status(404).json({ error: "Not found" });
      return res.json(result);
    } catch {
      captureServerError(new Error("Similar-company route failed"), { route: "/api/companies/:slug/similar" });
      return res.status(503).json({ error: "Similar companies are unavailable right now" });
    }
  });
}
