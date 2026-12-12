import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { companySlugSchema } from "../shared/companies";
import { jobCatalogProviderSchema, jobSourceStatusSchema, workModeSchema, type WorkMode } from "../shared/jobCatalog";
import type { JobsCoverageReport } from "../shared/jobsCoverage";
import { reachCompanyKeySchema, reachUtcTimestampSchema } from "../shared/reach";
import { getDb } from "./db";
import { loadGazetteer } from "./gazetteer";
import { createJobsCoverage, type JobsCoverageCatalogSnapshot, type JobsCoverageCountry } from "./jobsCoverage";
import { loadJobPlaceResolver } from "./jobPlaces";
import { defaultReachStore } from "./reachStore";
import { captureServerError } from "./sentry";

/** The first SELECT establishes one snapshot. The installed driver cannot combine
 * WITH CONSISTENT SNAPSHOT and READ ONLY with valid MySQL syntax. */
export const JOBS_COVERAGE_SNAPSHOT_CONFIG = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
export interface JobsCoverageSnapshotReader { execute(statement: SQL): Promise<object> }
export interface JobsCoverageDatabase {
  readSnapshot<T>(read: (snapshot: JobsCoverageSnapshotReader) => Promise<T>): Promise<T>;
}
export interface JobsCoverageStoreOptions { database?: () => Promise<JobsCoverageDatabase | null> }
export interface JobsCoverageStore { readCatalog(): Promise<JobsCoverageCatalogSnapshot> }

const count = z.union([z.number(), z.string().regex(/^(?:0|[1-9]\d*)$/).transform(Number)])
  .pipe(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER));
const id = count.pipe(z.number().min(1));
const timestamp = z.union([
  z.date().transform(value => value.toISOString()),
  z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d{1,6})?$/).transform(value => {
    const [second = "", fraction = ""] = value.split(".");
    return `${second.replace(" ", "T")}.${fraction.padEnd(3, "0").slice(0, 3)}Z`;
  }),
]).pipe(reachUtcTimestampSchema).nullable();
const companyRow = z.strictObject({ companyId: id, slug: companySlugSchema });
const domainRow = z.strictObject({ companyId: id, domain: z.string().refine(value => reachCompanyKeySchema.safeParse(`discovered:${value}`).success) });
const sourceRow = z.strictObject({
  sourceId: id, companyId: id, provider: jobCatalogProviderSchema, status: jobSourceStatusSchema,
  verifiedAt: timestamp, lastFetchedAt: timestamp, lastCount: count.nullable(), evidenceUrl: z.string().url().max(2048).nullable(),
});
const storedLocations = z.string().transform((value, ctx) => {
  try { return JSON.parse(value); }
  catch { ctx.addIssue({ code: "custom", message: "Invalid stored locations" }); return z.NEVER; }
}).pipe(z.array(z.string().max(300)));
const groupRow = z.strictObject({ sourceId: id, companyId: id, locations: storedLocations, workMode: workModeSchema, count: count.pipe(z.number().min(1)) });
function rows<T extends z.ZodType>(schema: T, result: object): z.output<T>[] {
  return z.tuple([z.array(schema), z.array(z.object({}).passthrough())]).parse(result)[0];
}
function unavailable(): Error { return new Error("jobs_coverage_catalog_unavailable"); }

/** Separate domain reads preserve companies without domains and never multiply sources/jobs by aliases. */
export function createJobsCoverageStore(options: JobsCoverageStoreOptions = {}): JobsCoverageStore {
  return { async readCatalog() {
    try {
      const database = await (options.database ?? productionDatabase)();
      if (!database) throw unavailable();
      return await database.readSnapshot(async snapshot => {
        const companies = rows(companyRow, await snapshot.execute(sql`
          SELECT c.id AS companyId, c.slug AS slug FROM companies c WHERE c.status = 'listed'`));
        const domains = rows(domainRow, await snapshot.execute(sql`
          SELECT d.companyId AS companyId, d.domain AS domain FROM companyDomains d
          INNER JOIN companies c ON c.id = d.companyId WHERE c.status = 'listed'`));
        const sources = rows(sourceRow, await snapshot.execute(sql`
          SELECT s.id AS sourceId, s.companyId AS companyId, s.provider AS provider, s.status AS status,
            s.verifiedAt AS verifiedAt, s.lastFetchedAt AS lastFetchedAt, s.lastCount AS lastCount, s.evidenceUrl AS evidenceUrl
          FROM companyJobSources s INNER JOIN companies c ON c.id = s.companyId WHERE c.status = 'listed'`));
        const jobGroups = rows(groupRow, await snapshot.execute(sql`
          SELECT j.sourceId AS sourceId, j.companyId AS companyId, ANY_VALUE(j.locations) AS locations,
            j.workMode AS workMode, COUNT(*) AS count FROM catalogJobs j
          INNER JOIN companies c ON c.id = j.companyId
          INNER JOIN companyJobSources s ON s.id = j.sourceId AND s.companyId = j.companyId
          WHERE c.status = 'listed' AND s.status = 'verified' AND j.closedAt IS NULL
          GROUP BY j.sourceId, j.companyId, SHA2(j.locations, 256), j.workMode`));
        const listed = new Map(companies.map(company => [company.companyId, { ...company, domains: [] as string[] }]));
        if (listed.size !== companies.length || new Set(companies.map(company => company.slug)).size !== companies.length) throw unavailable();
        const aliases = new Set<string>();
        for (const row of domains) {
          const company = listed.get(row.companyId);
          if (!company || aliases.has(row.domain)) throw unavailable();
          aliases.add(row.domain);
          company.domains.push(row.domain);
        }
        const bySource = new Map(sources.map(source => [source.sourceId, source]));
        if (bySource.size !== sources.length || sources.some(source => !listed.has(source.companyId))) throw unavailable();
        const groups = new Set<string>();
        for (const group of jobGroups) {
          const source = bySource.get(group.sourceId);
          const key = JSON.stringify([group.sourceId, group.companyId, group.locations, group.workMode]);
          if (!source || source.companyId !== group.companyId || source.status !== "verified" || groups.has(key)) throw unavailable();
          groups.add(key);
        }
        return { companies: Array.from(listed.values()), sources, jobGroups };
      });
    } catch { throw unavailable(); }
  } };
}

async function productionDatabase(): Promise<JobsCoverageDatabase | null> {
  const db = await getDb();
  return db ? { readSnapshot: read => db.transaction(tx => read({ execute: statement => tx.execute(statement) }), JOBS_COVERAGE_SNAPSHOT_CONFIG) } : null;
}

/** Only stored catalog and optional aggregate reach reads; no seed, refresh or provider request. */
export async function readJobsCoverage(now?: Date, weekAnchor?: Date): Promise<JobsCoverageReport> {
  // Load inside readCatalog so a missing/corrupt bundled resolver is a catalog failure,
  // observed by the service, rather than a plausible report with no known countries.
  let countriesFor: (locations: readonly string[], workMode: WorkMode) => readonly JobsCoverageCountry[] = () => { throw unavailable(); };
  return createJobsCoverage({
    readCatalog: async () => {
      const [places, gazetteer] = await Promise.all([loadJobPlaceResolver(), loadGazetteer()]);
      countriesFor = (locations, workMode) => {
        const countries = new Map<string, JobsCoverageCountry>();
        for (const id of places.resolve(locations, workMode).placeIds) {
          const place = gazetteer.get(id);
          if (place?.kind === "country") countries.set(place.countryCode, { code: place.countryCode, name: place.name });
        }
        return Array.from(countries.values());
      };
      return createJobsCoverageStore().readCatalog();
    },
    countriesFor: (locations, workMode) => countriesFor(locations, workMode),
    readReach: async window => {
      const store = await defaultReachStore();
      if (!store) throw new Error("jobs_coverage_reach_unavailable");
      return store.readWeek(window);
    },
    onFailure: code => captureServerError(new Error(code), { route: "jobs-coverage", code }),
  })(now, weekAnchor);
}
