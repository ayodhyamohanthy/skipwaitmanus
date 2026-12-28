import { z } from "zod";
import { companySlugSchema } from "../shared/companies";
import { jobCatalogProviderSchema, jobSourceStatusSchema, workModeSchema, type WorkMode } from "../shared/jobCatalog";
import { jobsCoverageReportSchema, type JobsCoverageReport } from "../shared/jobsCoverage";
import { JOB_CATALOG_PER_ORG_REFRESH_MS, isPerOrgCatalogProvider } from "./jobSources/cadence";
import { JOB_CATALOG_REFRESH_MS } from "./jobSources/catalogSyncStore";
import { REACH_TELEMETRY_ENABLED, reachCollectionDaySchema, reachCompanyKeySchema, reachCountsSchema,
  reachUtcDaySchema, reachUtcTimestampSchema } from "../shared/reach";
import type { ReachWeekRows } from "./reachStore";

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const id = count.min(1);
const timestamp = reachUtcTimestampSchema.nullable();
const countrySchema = z.strictObject({ code: z.string().regex(/^[A-Z]{2}$/), name: z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f-\u009f]+$/) });
const catalogSnapshotSchema = z.strictObject({
  /** Current LISTED companies, including those without any source, for alias reconciliation. */
  companies: z.array(z.strictObject({ companyId: id, slug: companySlugSchema,
    domains: z.array(z.string().refine(domain => reachCompanyKeySchema.safeParse(`discovered:${domain}`).success)) })),
  sources: z.array(z.strictObject({ sourceId: id, companyId: id, provider: jobCatalogProviderSchema,
    status: jobSourceStatusSchema, verifiedAt: timestamp, lastFetchedAt: timestamp, lastCount: count.nullable(),
    evidenceUrl: z.string().url().nullable() })),
  /** SQL groups OPEN jobs by source/company/location vocabulary; the projection rechecks the source/company join. */
  jobGroups: z.array(z.strictObject({ sourceId: id, companyId: id, locations: z.array(z.string()), workMode: workModeSchema, count: count.min(1) })),
});
export type JobsCoverageCountry = z.infer<typeof countrySchema>;
export type JobsCoverageCatalogSnapshot = z.infer<typeof catalogSnapshotSchema>;
export type JobsCoverageFailure = "catalog_read_failed" | "catalog_invalid" | "reach_read_failed" | "reach_invalid";
export interface JobsCoverageDeps {
  /** Read-only consistent snapshot; no provider refresh, admission or persistence. */
  readCatalog(): Promise<JobsCoverageCatalogSnapshot>;
  /** Resolve known location ancestors, once per country; remote-only/ambiguous text returns [], never HQ guesses. */
  countriesFor(locations: readonly string[], workMode: WorkMode): readonly JobsCoverageCountry[];
  readReach?(window: { firstDay: string; lastDay: string }): Promise<ReachWeekRows>;
  /** Injection for deterministic tests; production defaults to the existing unchanged source switch. */
  reachEnabled?(): boolean;
  onFailure?(code: JobsCoverageFailure): void;
}
type Catalog = Extract<JobsCoverageReport["catalog"], { state: "ok" }>;
type Alias = { key: string; companyId: number };
const DAY_MS = 86_400_000;
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
function add(a: number, b: number): number {
  const sum = a + b;
  if (!Number.isSafeInteger(sum)) throw new Error("coverage_invalid_count");
  return sum;
}
function unique<T>(rows: T[], key: (row: T) => string | number): void {
  if (new Set(rows.map(key)).size !== rows.length) throw new Error("coverage_duplicate_group");
}
function previousWeek(anchor: Date): JobsCoverageReport["window"] {
  const midnight = Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate());
  const end = midnight - ((anchor.getUTCDay() + 6) % 7) * DAY_MS;
  return { weekStart: new Date(end - 7 * DAY_MS).toISOString().slice(0, 10), weekEndExclusive: new Date(end).toISOString() };
}

function projectCatalog(input: JobsCoverageCatalogSnapshot, deps: JobsCoverageDeps, now: Date) {
  const rows = catalogSnapshotSchema.parse(input);
  unique(rows.companies, row => row.companyId); unique(rows.sources, row => row.sourceId);
  const aliases = new Map<string, Alias>();
  for (const company of rows.companies) {
    for (const key of [`directory:${company.slug}`, ...company.domains.map(domain => `discovered:${domain}`)]) {
      if (aliases.has(key)) throw new Error("coverage_ambiguous_alias");
      aliases.set(key, { key: `directory:${company.slug}`, companyId: company.companyId });
    }
  }
  const listed = new Set(rows.companies.map(row => row.companyId));
  const sources = new Map(rows.sources.filter(row => listed.has(row.companyId)).map(row => [row.sourceId, row]));
  const openCounts = new Map<number, number>();
  const countries = new Map<string, JobsCoverageCountry & { openJobs: number }>();
  let openJobs = 0, jobsWithoutCountry = 0;
  for (const group of rows.jobGroups) {
    const source = sources.get(group.sourceId);
    if (!source || source.companyId !== group.companyId || source.status !== "verified") continue;
    openJobs = add(openJobs, group.count);
    openCounts.set(source.sourceId, add(openCounts.get(source.sourceId) ?? 0, group.count));
    const resolved = z.array(countrySchema).parse(deps.countriesFor(group.locations, group.workMode));
    const seen = new Set<string>();
    if (resolved.length === 0) jobsWithoutCountry = add(jobsWithoutCountry, group.count);
    for (const country of resolved) {
      const existing = countries.get(country.code);
      if (existing && existing.name !== country.name) throw new Error("coverage_ambiguous_country");
      if (seen.has(country.code)) continue;
      seen.add(country.code);
      countries.set(country.code, { ...country, openJobs: add(existing?.openJobs ?? 0, group.count) });
    }
  }
  const providers = new Map<Catalog["providers"][number]["provider"], Catalog["providers"][number]>();
  const readable = new Set<number>(), freshMatching = new Set<number>();
  // Per company, the best evidence any of its sources gives: 0 fresh with a matching count, 1 read in time with a
  // count mismatch, 2 due and waiting its turn, 3 past two whole intervals. A company with two sources is described by
  // the strongest one, so the three counts below partition the readable set instead of overlapping inside it.
  const rank = new Map<number, number>();
  // JOBS-coverage-freshness (owner, 28 Dec 2026): freshness is judged against each source's own sweep interval, not a
  // global hour. A full sweep of one large board takes many sweeps - capgemini alone is 6,157 postings over 40 pages a
  // pass - so at any moment almost every company is legitimately mid-cycle, and a one-hour bar measured the clock
  // rather than the crawler: it reported 1 of 714 readable companies fresh when the catalog held 51,804 open jobs.
  // What is worth an alert is a source past its own interval that was not swept. That is `dueNotSweptCompanies`, and
  // it is the only fault in this block.
  const dueNotSwept = new Set<number>(), countMismatch = new Set<number>();
  const keep = (companyId: number, value: number) => rank.set(companyId, Math.min(rank.get(companyId) ?? value, value));
  let oldestReadAt: string | null = null, newestReadAt: string | null = null;
  for (const source of Array.from(sources.values())) {
    const provider = providers.get(source.provider) ?? { provider: source.provider, sources: 0, currentlyFailingSources: 0 };
    provider.sources = add(provider.sources, 1);
    provider.currentlyFailingSources = add(provider.currentlyFailingSources, source.status === "failing" ? 1 : 0);
    providers.set(source.provider, provider);
    if (source.status !== "verified" || source.verifiedAt === null || Date.parse(source.verifiedAt) > now.getTime() ||
      source.evidenceUrl === null || source.lastFetchedAt === null || source.lastCount === null) continue;
    const age = now.getTime() - Date.parse(source.lastFetchedAt);
    if (age < 0) continue;
    readable.add(source.companyId);
    if (oldestReadAt === null || source.lastFetchedAt < oldestReadAt) oldestReadAt = source.lastFetchedAt;
    if (newestReadAt === null || source.lastFetchedAt > newestReadAt) newestReadAt = source.lastFetchedAt;
    // ANY source's last STORED NORMALIZED read can agree. Other sources/full employer careers-site completeness are unproven.
    const interval = isPerOrgCatalogProvider(source.provider) ? JOB_CATALOG_PER_ORG_REFRESH_MS : JOB_CATALOG_REFRESH_MS;
    // Three bands, because "past its interval" is not the same as "missed": a sweep reaches every board in turn, so a
    // source between one and two intervals old is due and waiting its turn, which is the normal state of almost every
    // company at any moment. Past two whole intervals it has missed a sweep it should have had, and that is the fault.
    if (age > 2 * interval) { keep(source.companyId, 3); continue; }
    if (age > interval) { keep(source.companyId, 2); continue; }
    // Swept within its own interval: the stored open rows either agree with the count that read reported, or they do
    // not. The second is a disagreement between the catalog and the last read, not a stale board.
    if ((openCounts.get(source.sourceId) ?? 0) === source.lastCount) keep(source.companyId, 0);
    else keep(source.companyId, 1);
  }
  for (const [companyId, value] of rank) {
    if (value === 0) freshMatching.add(companyId);
    else if (value === 1) countMismatch.add(companyId);
    else if (value === 3) dueNotSwept.add(companyId);
  }
  const catalog: Catalog = { state: "ok", openJobs, readableCompanies: readable.size, freshMatchingCompanies: freshMatching.size,
    countMismatchCompanies: countMismatch.size, dueNotSweptCompanies: dueNotSwept.size,
    oldestReadAt, newestReadAt, countries: Array.from(countries.values()).sort((a, b) => compare(a.code, b.code)), jobsWithoutCountry,
    providers: Array.from(providers.values()).sort((a, b) => compare(a.provider, b.provider)), failureHistory: "unavailable" };
  return { catalog, aliases, freshMatching };
}

function parentDomainKeys(key: string): string[] {
  if (!key.startsWith("discovered:")) return [];
  const parents: string[] = [];
  const lastDot = key.lastIndexOf(".");
  for (let dot = key.indexOf("."); dot < lastDot; dot = key.indexOf(".", dot + 1)) {
    parents.push(`discovered:${key.slice(dot + 1)}`);
  }
  return parents;
}

/** Match both directions of REACH's directoryOwnerOf without scanning the directory per search.
 * Exact ownership wins. For related domains, null records conflicting owners in any order. */
function createAliasLookup(aliases: ReadonlyMap<string, Alias>) {
  const childOwners = new Map<string, Alias | null>();
  const combine = (owner: Alias | null | undefined, candidate: Alias) =>
    owner === undefined || owner?.companyId === candidate.companyId ? candidate : null;
  aliases.forEach((alias, key) => {
    for (const parent of parentDomainKeys(key)) {
      childOwners.set(parent, combine(childOwners.get(parent), alias));
    }
  });
  return (key: string): Alias | undefined => {
    const exact = aliases.get(key);
    if (exact) return exact;
    let owner = childOwners.get(key);
    for (const parent of parentDomainKeys(key)) {
      const candidate = aliases.get(parent);
      if (candidate) owner = combine(owner, candidate);
    }
    return owner ?? undefined;
  };
}

const reachWeekSchema = z.strictObject({
  companies: z.array(reachCountsSchema.extend({ companyKey: reachCompanyKeySchema }).refine(row => {
    const sum = row.reachableSearches + row.presentUnavailableSearches + row.noReferrerSearches + row.unknownSearches;
    return Number.isSafeInteger(sum) && sum === row.resolvedSearches;
  })).max(100_000),
  collectionDays: z.array(reachCollectionDaySchema).max(7), earliestStartedAt: timestamp,
  searchers: z.array(z.strictObject({ dayUtc: reachUtcDaySchema, hashKeyEpoch: z.string().regex(/^[a-f0-9]{64}$/), count })),
});
function projectReach(input: ReachWeekRows, window: JobsCoverageReport["window"], projection: ReturnType<typeof projectCatalog>): JobsCoverageReport["topSearched"] {
  const rows = reachWeekSchema.parse(input);
  unique(rows.companies, row => row.companyKey); unique(rows.collectionDays, row => row.dayUtc);
  unique(rows.searchers, row => `${row.dayUtc}:${row.hashKeyEpoch}`);
  const start = `${window.weekStart}T00:00:00.000Z`;
  for (const row of [...rows.collectionDays, ...rows.searchers]) {
    if (row.dayUtc < window.weekStart || `${row.dayUtc}T00:00:00.000Z` >= window.weekEndExclusive) throw new Error("coverage_reach_day");
  }
  const lookupAlias = createAliasLookup(projection.aliases);
  const ranked = new Map<string, Alias & { searches: number }>();
  let total = 0;
  for (const row of rows.companies) {
    total = add(total, row.resolvedSearches);
    if (row.resolvedSearches === 0) continue;
    const alias = lookupAlias(row.companyKey);
    const key = alias?.key ?? row.companyKey;
    const previous = ranked.get(key);
    ranked.set(key, { key, companyId: alias?.companyId ?? 0, searches: add(previous?.searches ?? 0, row.resolvedSearches) });
  }
  if (rows.earliestStartedAt === null || rows.earliestStartedAt > start || rows.collectionDays.length !== 7) return { state: "collecting" };
  const cohort = Array.from(ranked.values()).sort((a, b) => b.searches - a.searches || compare(a.key, b.key)).slice(0, 1000);
  if (cohort.length === 0) return { state: "empty" };
  const matchingCompanies = cohort.filter(row => projection.freshMatching.has(row.companyId)).length;
  return { state: "ok", sampleSize: cohort.length, matchingCompanies, share: matchingCompanies / cohort.length };
}

/** Read-only service. weekAnchor selects the previous full UTC week independently of the actual freshness clock. */
export function createJobsCoverage(deps: JobsCoverageDeps): (now?: Date, weekAnchor?: Date) => Promise<JobsCoverageReport> {
  return async (now = new Date(), weekAnchor = now) => {
    const enabled = deps.reachEnabled?.() ?? REACH_TELEMETRY_ENABLED;
    const report: JobsCoverageReport = { version: 1, generatedAt: reachUtcTimestampSchema.parse(now.toISOString()),
      window: previousWeek(weekAnchor), catalog: { state: "unavailable" }, topSearched: { state: enabled ? "unavailable" : "disabled" } };
    const failed = (code: JobsCoverageFailure) => {
      try { deps.onFailure?.(code); } catch { /* An observer must never turn a closed failure into a raw response error. */ }
      return report;
    };
    let catalogRows: JobsCoverageCatalogSnapshot;
    try { catalogRows = await deps.readCatalog(); } catch { return failed("catalog_read_failed"); }
    let projection: ReturnType<typeof projectCatalog>;
    try {
      projection = projectCatalog(catalogRows, deps, now);
      jobsCoverageReportSchema.parse({ ...report, catalog: projection.catalog });
      report.catalog = projection.catalog;
    } catch (error) { console.error("DBGZOD", String(error).slice(0, 900)); return failed("catalog_invalid"); }
    if (!enabled) return report;
    if (!deps.readReach) return failed("reach_read_failed");
    let reachRows: ReachWeekRows;
    try {
      const lastDay = new Date(Date.parse(report.window.weekEndExclusive) - DAY_MS).toISOString().slice(0, 10);
      reachRows = await deps.readReach({ firstDay: report.window.weekStart, lastDay });
    } catch { return failed("reach_read_failed"); }
    try {
      report.topSearched = projectReach(reachRows, report.window, projection);
      return jobsCoverageReportSchema.parse(report);
    } catch { report.topSearched = { state: "unavailable" }; return failed("reach_invalid"); }
  };
}
