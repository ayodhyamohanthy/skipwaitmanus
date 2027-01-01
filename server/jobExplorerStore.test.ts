import { MySqlDialect, type MySqlTransactionConfig } from "drizzle-orm/mysql-core";
import { MySql2Session } from "drizzle-orm/mysql2";
import { createPool } from "mysql2/promise";
import { sql, type SQL } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { jobFunctionSchema } from "../shared/jobFunctions";
import { jobTitleTermPattern } from "../shared/jobTitleTerms";
import { JOBS_RESULTS_MAX_OFFSET, jobsResultsQuerySchema, jobsResultsResponseSchema } from "../shared/jobsResults";
import { createGazetteer, gazetteerSchema } from "./gazetteer";
import { createJobPlaceResolver, type JobPlaceResolver } from "./jobPlaces";
import {
  buildJobByIdQuery, buildJobExplorerQueries, createJobExplorerStore, interleaveEmployers, JobExplorerUnavailableError,
  JOB_EXPLORER_FACET_CACHE_TTL_MS, JOB_EXPLORER_SNAPSHOT_CONFIG, SEARCH_EMPLOYER_PAGE_CAP, type JobExplorerDatabase, type JobExplorerSnapshot,
} from "./jobExplorerStore";

const connection = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({
  ...await importOriginal<typeof import("./db")>(), getDb: connection.getDb,
}));

const now = new Date("2026-12-02T12:00:00.000Z");
const postedCutoffs = [
  new Date("2026-12-01T12:00:00.000Z"), now,
  new Date("2026-11-25T12:00:00.000Z"), now,
  new Date("2026-11-02T12:00:00.000Z"), now,
];
const jobFunction = jobFunctionSchema.options[0];
const pages: Array<[number, number, number | null]> = [[50, 500, 100], [450, 500, null], [JOBS_RESULTS_MAX_OFFSET, 1_000_100, null]];
const render = (statement: SQL) => new MySqlDialect().sqlToQuery(statement);
const query = (input = {}) => jobsResultsQuerySchema.parse(input);
const row = (id = 1) => ({
  id, companyId: 42, companySlug: "acme", companyName: "Acme", title: "Engineer",
  locations: '["London","London","Paris"]', workMode: "hybrid", department: null,
  jobFunction, level: 7, applyUrl: "https://acme.example/jobs/1", snippet: "Stored snippet",
  publishedAt: new Date("2026-12-01T12:00:00.000Z"),
  employmentType: "full_time", salaryMin: 100000, salaryMax: 140000, salaryCurrency: "USD", salaryPeriod: "year",
});

const placeResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
  version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
  modified: "Filtered, normalized and coordinates rounded to two decimals.",
  sources: [
    { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
    { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
    { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
  ],
  places: [
    { kind: "country", id: 1, name: "Ireland", asciiName: "Ireland", aliases: ["Ireland", "IE"], countryCode: "IE", population: 5_000_000 },
    { kind: "country", id: 2, name: "India", asciiName: "India", aliases: ["India", "IN"], countryCode: "IN", population: 1_400_000_000 },
    { kind: "region", id: 10, name: "Leinster", asciiName: "Leinster", aliases: [], countryCode: "IE", regionCode: "IE.L", population: 0 },
    { kind: "region", id: 11, name: "Karnataka", asciiName: "Karnataka", aliases: [], countryCode: "IN", regionCode: "IN.19", population: 0 },
    { kind: "city", id: 100, name: "Dublin", asciiName: "Dublin", aliases: [], countryCode: "IE", regionCode: "IE.L", population: 1_024_027, latitude: 53.35, longitude: -6.26, featureCode: "PPL" },
    { kind: "city", id: 101, name: "Bengaluru", asciiName: "Bengaluru", aliases: ["Bangalore"], countryCode: "IN", regionCode: "IN.19", population: 8_495_492, latitude: 12.97, longitude: 77.59, featureCode: "PPL" },
  ],
})));

const DEFAULT_FACETS = () => [
  [{ locations: '["London"]', workMode: "hybrid", count: "1200" }],
  [{ slug: "acme", name: "Acme", count: "1250" }],
  [{ value: "hybrid", count: 1300 }],
  [{ value: "7", count: "1400" }], [{ value: jobFunction, count: 1500 }],
  [{ value: "day", count: 1600 }, { value: "week", count: 1700 }, { value: "month", count: 1800 }],
  [{ value: "full_time", count: 1900 }, { value: "contract", count: 1850 }],
  [{ value: "posted", count: 2000 }],
  [{ value: "verified", count: 2100 }],
  [{ value: "Technology", count: 2200 }],
] as object[][];

function facetCount(rows: object[], key: string): number {
  const found = rows.find(item => "value" in item && (item as { value?: unknown }).value === key) as { count?: unknown } | undefined;
  return found ? Number(found.count) : 0;
}

/** The summary row the store's single scalar scan returns for these fixture facets. */
function summaryRowFor(total: number, facets: object[][], filtered: ReadonlySet<string>) {
  const posted = facets[5] ?? [];
  const employment = facets[6] ?? [];
  const workModes = facets[2] ?? [];
  return {
    total: String(total),
    location_total: String(total),
    updated_at: null as string | null,
    posted_salary: filtered.has("postedSalary") ? null : facetCount(facets[7] ?? [], "posted"),
    referrer_count: filtered.has("referrer") ? null : facetCount(facets[8] ?? [], "verified"),
    posted_day: filtered.has("posted") ? null : facetCount(posted, "day"),
    posted_week: filtered.has("posted") ? null : facetCount(posted, "week"),
    posted_month: filtered.has("posted") ? null : facetCount(posted, "month"),
    work_onsite: filtered.has("workModes") ? null : facetCount(workModes, "onsite"),
    work_hybrid: filtered.has("workModes") ? null : facetCount(workModes, "hybrid"),
    work_remote: filtered.has("workModes") ? null : facetCount(workModes, "remote"),
    work_unknown: filtered.has("workModes") ? null : facetCount(workModes, "unknown"),
    employment_full_time: filtered.has("employmentTypes") ? null : facetCount(employment, "full_time"),
    employment_part_time: filtered.has("employmentTypes") ? null : facetCount(employment, "part_time"),
    employment_contract: filtered.has("employmentTypes") ? null : facetCount(employment, "contract"),
    employment_temporary: filtered.has("employmentTypes") ? null : facetCount(employment, "temporary"),
    employment_internship: filtered.has("employmentTypes") ? null : facetCount(employment, "internship"),
  };
}

/** The single UNION ALL detail read: levels, functions and every scalar facet whose own filter is set. */
function unionRowsFor(facets: object[][], filtered: ReadonlySet<string>): object[] {
  const rows: object[] = [];
  const push = (facet: string, items: object[]) => {
    for (const item of items) {
      const { value, count } = item as { value: string; count: number | string };
      rows.push({ facet, a: String(value), b: "", count });
    }
  };
  push("levels", facets[3] ?? []);
  push("functions", facets[4] ?? []);
  if (filtered.has("workModes")) push("workModes", facets[2] ?? []);
  if (filtered.has("employmentTypes")) push("employmentTypes", facets[6] ?? []);
  if (filtered.has("posted")) push("posted", facets[5] ?? []);
  if (filtered.has("postedSalary")) push("postedSalary", facets[7] ?? []);
  if (filtered.has("referrer")) push("referrer", facets[8] ?? []);
  return rows;
}

/** The five aggregate replies in execution order: summary, locations, companies, industries, facet union. */
function aggregateReplies(total = 1, facets: object[][] = DEFAULT_FACETS(), filtered: ReadonlySet<string> = new Set()) {
  return [
    [[summaryRowFor(total, facets, filtered)], []],
    [facets[0] ?? [], []],
    [facets[1] ?? [], []],
    [facets[9] ?? [], []],
    [unionRowsFor(facets, filtered), []],
  ];
}

function fixture(options: {
  total?: number;
  rows?: object[];
  facets?: object[][];
  present?: number[];
  allPresent?: number[];
  vocabulary?: object[];
  pages?: number;
  filtered?: string[];
  summary?: object;
  union?: object[];
  locations?: object[];
  companies?: object[];
  industries?: object[];
  places?: JobPlaceResolver;
  discover?: (query: string) => Promise<{ companies: readonly { name: string }[] }>;
} = {}) {
  const facets = options.facets ?? DEFAULT_FACETS();
  const filtered = new Set(options.filtered ?? []);
  const aggregates = aggregateReplies(options.total ?? 1, facets, filtered);
  if (options.summary !== undefined) aggregates[0] = [[options.summary], []];
  if (options.locations !== undefined) aggregates[1] = [options.locations, []];
  if (options.companies !== undefined) aggregates[2] = [options.companies, []];
  if (options.industries !== undefined) aggregates[3] = [options.industries, []];
  if (options.union !== undefined) aggregates[4] = [options.union, []];
  const pagesToReply = options.pages ?? 1;
  const replies: object[] = [
    ...(options.vocabulary ? [[options.vocabulary, []]] : []),
    ...aggregates,
    ...Array.from({ length: pagesToReply }, () => [options.rows ?? [row()], []]),
  ];
  let index = 0;
  const execute = vi.fn(async (_statement: SQL): Promise<object> => {
    const reply = replies[index++];
    if (!reply) throw new Error("Unexpected SQL read");
    return reply;
  });
  const presentCompanyIds = vi.fn(async (_ids: readonly number[]): Promise<ReadonlySet<number>> => new Set(options.present ?? []));
  const presentCompanyIdsAll = vi.fn(async (): Promise<ReadonlySet<number>> => new Set(options.allPresent ?? []));
  const snapshot: JobExplorerSnapshot = { execute, presentCompanyIds, presentCompanyIdsAll };
  const readSnapshot = vi.fn(async <T>(read: (source: JobExplorerSnapshot) => Promise<T>): Promise<T> => read(snapshot));
  const database: JobExplorerDatabase = { readSnapshot };
  return { store: createJobExplorerStore({ database: async () => database, now: () => now, places: async () => options.places ?? placeResolver, discover: options.discover ?? (async () => ({ companies: [] })) }), execute, presentCompanyIds, presentCompanyIdsAll, readSnapshot };
}

describe("job explorer SQL plan", () => {
  it("PERF-jobs-results-latency: a cold result read issues six statements, one summary scan for total and unfiltered scalar facets", () => {
    const plan = buildJobExplorerQueries(query(), now);
    const summary = render(plan.summary);
    expect(summary.sql).toContain("COUNT(*) AS total");
    expect(summary.sql).not.toContain("GROUP BY");
    expect(summary.sql).not.toContain("UNION ALL");
    // One CASE count per unfiltered scalar value, on one WHERE scan.
    for (const window of ["day", "week", "month"]) expect(summary.sql).toContain(`COUNT(CASE WHEN`);
    expect(summary.sql).toContain("AS `posted_day`");
    expect(summary.sql).toContain("AS `posted_salary`");
    expect(summary.sql).toContain("AS `referrer_count`");
    for (const mode of ["onsite", "hybrid", "remote", "unknown"]) expect(summary.sql).toContain(`AS \`work_${mode}\``);
    for (const type of ["full_time", "part_time", "contract", "temporary", "internship"]) expect(summary.sql).toContain(`AS \`employment_${type}\``);
    expect(summary.sql.match(/FROM catalogJobs j/g)).toHaveLength(1);
    // The union statement carries the small grouped facets and no filtered scalar facet when none is set.
    const union = render(plan.facetUnion);
    expect(union.sql).toContain("'levels' AS facet");
    expect(union.sql).toContain("'functions' AS facet");
    expect(union.sql).not.toContain("'workModes' AS facet");
    expect(union.sql).not.toContain("'posted' AS facet");
    expect(union.sql).not.toContain("'referrer' AS facet");
    // The old twelve-statement plan's COUNT(DISTINCT j.id) is gone: every join is 1:1 on a primary key.
    for (const statement of [plan.summary, plan.locations, plan.companies, plan.industries, plan.facetUnion]) {
      expect(render(statement).sql).not.toContain("COUNT(DISTINCT");
    }
  });

  it("PERF-jobs-results-latency: filtered scalar facets move to the one UNION ALL statement, keeping every facet disjunctive", () => {
    const presentIds = new Set([42]);
    const plan = buildJobExplorerQueries(query({
      q: "engineer", location: "London", company: ["stripe", "openai"], workMode: "hybrid", level: 7,
      function: jobFunction, posted: "week", employmentType: "full_time", postedSalary: "posted",
      referrer: "verified", industry: "Technology",
    }), now, sql`j.locations = ${"London"}`, presentIds);
    const qParam = "+(engineer* developer* dev devops* \"dev ops\")";
    const summary = render(plan.summary);
    // Every filtered scalar column is NULL in the summary; its facet arrives from the union instead.
    for (const column of ["posted_day", "posted_week", "posted_month", "posted_salary", "referrer_count", "work_onsite", "work_hybrid", "work_remote", "work_unknown", "employment_full_time", "employment_part_time", "employment_contract", "employment_temporary", "employment_internship"]) {
      expect(summary.sql).toContain(`NULL AS \`${column}\``);
    }
    expect(summary.sql).toContain("j.workMode = ?");
    expect(render(plan.locations).params).not.toContain("London");
    expect(render(plan.companies).params).not.toContain("openai");
    expect(render(plan.industries).params).not.toContain("Technology");

    const union = render(plan.facetUnion);
    for (const facet of ["levels", "functions", "workModes", "employmentTypes", "posted", "postedSalary", "referrer"]) {
      expect(union.sql).toContain(`'${facet}' AS facet`);
    }
    // Every union branch keeps q; each facet removes only its own filter.
    expect(union.sql.match(/MATCH\(j\.title\) AGAINST \(\? IN BOOLEAN MODE\)/g)?.length).toBeGreaterThanOrEqual(9);
    expect(union.params).toContain(qParam);
    const branchSql = (facet: string) => union.sql.split("UNION ALL").find(branch => branch.includes(`'${facet}' AS facet`)) ?? "";
    // Each branch removes only its own filter's predicate and keeps the other nine.
    expect(branchSql("workModes")).not.toContain("j.workMode = ?");
    expect(branchSql("workModes")).toContain("j.level = ?");
    expect(branchSql("levels")).not.toContain("j.level = ?");
    expect(branchSql("levels")).toContain("j.workMode = ?");
    expect(branchSql("levels")).toContain("j.employmentType = ?");
    expect(branchSql("levels")).toContain("c.industry = ?");
    expect(branchSql("employmentTypes")).not.toContain("j.employmentType = ?");
    expect(branchSql("employmentTypes")).toContain("j.workMode = ?");
    expect(union.sql.split("UNION ALL").filter(branch => branch.includes("'posted' AS facet"))).toHaveLength(3);
    expect(branchSql("referrer").match(/c\.id IN \(/g)).toHaveLength(1);
    expect(branchSql("referrer")).toContain("j.workMode = ?");
    expect(union.sql).not.toMatch(/\bLIMIT\b/i);
  });

  it("uses only open jobs at listed companies and verified sources bound to the same company", () => {
    const plan = buildJobExplorerQueries(query(), now);
    for (const statement of [plan.summary, plan.locations, plan.companies, plan.industries, plan.facetUnion, plan.page]) {
      const { sql, params } = render(statement);
      expect(sql).toContain("FROM catalogJobs j");
      expect(sql).toContain("c.id = j.companyId");
      expect(sql).toContain("s.id = j.sourceId AND s.companyId = j.companyId");
      expect(sql).toContain("j.closedAt IS NULL");
      expect(sql).toContain("s.status = 'verified'");
      expect(sql).toContain("c.status = 'listed'");
      expect(params).toEqual(statement === plan.page ? [50, 0] : statement === plan.summary ? [
        ...postedCutoffs,
        "onsite", "hybrid", "remote", "unknown",
        "full_time", "part_time", "contract", "temporary", "internship",
      ] : []);
      expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|NOW|FOR UPDATE)\b/i);
    }
  });

  it("parameterizes q as bounded whole-word title terms instead of raw substring LIKE", () => {
    const q = "50%_\\' OR 1=1 --";
    const statement = render(buildJobExplorerQueries(query({ q }), now).summary);
    expect(statement.sql).not.toContain(q);
    expect(statement.sql).toContain("REGEXP_LIKE");
    expect(statement.sql).not.toContain("j.snippet LIKE ?");
    expect(statement.sql).not.toContain("c.name LIKE ?");
    expect(statement.sql).not.toContain("j.locations LIKE ?");
    expect(statement.params).toContain(jobTitleTermPattern("50", "[:alnum:]"));
    expect(statement.params.some(param => typeof param === "string" && param.includes("OR 1=1"))).toBe(false);
  });

  it("filters employment type, posted salary, the presence verdict and directory industry (JOBS-filters-more)", () => {
    const presentIds = new Set([11, 22]);
    const summary = render(buildJobExplorerQueries(query({ employmentType: "contract", postedSalary: "posted", referrer: "verified", industry: "Technology" }), now, undefined, presentIds).summary);
    expect(summary.sql).toContain("j.employmentType = ?");
    expect(summary.sql).toContain("(j.salaryMin IS NOT NULL OR j.salaryMax IS NOT NULL)");
    expect(summary.sql).toContain("c.id IN (?, ?)");
    expect(summary.sql).toContain("c.industry = ?");
    expect(summary.params).toEqual(expect.arrayContaining(["contract", 11, 22, "Technology"]));

    // No present company means the verified-referrer filter matches nothing, never every job.
    const none = render(buildJobExplorerQueries(query({ referrer: "verified" }), now).summary);
    expect(none.sql).toContain("FALSE");
    expect(none.sql).toContain("NULL AS `referrer_count`");
  });

  it("counts only stated employment types and non-empty industries, with posted-salary and presence counts (JOBS-filters-more)", () => {
    const plan = buildJobExplorerQueries(query(), now, undefined, new Set([42]));
    const summary = render(plan.summary);
    // Only the five stated employment types get a CASE column; the unknown marker has none.
    for (const type of ["full_time", "part_time", "contract", "temporary", "internship"]) {
      expect(summary.sql).toContain(`AS \`employment_${type}\``);
    }
    expect(summary.sql).not.toContain("employment_unknown");
    expect(summary.sql).toContain("j.salaryMin IS NOT NULL OR j.salaryMax IS NOT NULL");
    expect(summary.params).toContain(42);
    expect(render(plan.industries).sql).toContain("c.industry <> ''");
    expect(render(plan.industries).sql).toContain("GROUP BY c.industry ORDER BY count DESC, c.industry ASC");
  });

  it("orders relevant sort by exact title, title prefix, phrase, word-group match, then newest (JOBS-filters-company-sort, D-503)", () => {
    const newestPlan = render(buildJobExplorerQueries(query({ q: "frontend developer", sort: "newest" }), now).page);
    expect(newestPlan.sql).toContain("ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");

    const relevantWithQuery = render(buildJobExplorerQueries(query({ q: "frontend developer", sort: "relevant" }), now).page);
    // SEARCH-employer-diversity (D-1270): the relevance tiers stay the ranking, inside the employer round-robin.
    expect(relevantWithQuery.sql).toContain("ROW_NUMBER() OVER (PARTITION BY CASE WHEN 1 = 1 THEN 0 ELSE 1 END, j.companyId ORDER BY (LOWER(j.title) = ?) DESC, (j.title LIKE ?) DESC, (j.title LIKE ?) DESC");
    expect(relevantWithQuery.sql).toContain("j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC)");
    expect(relevantWithQuery.sql).toContain("LIMIT ? OFFSET ?");
    expect(relevantWithQuery.params).toContain("frontend developer");
    expect(relevantWithQuery.params).toContain("frontend developer%");
    expect(relevantWithQuery.params).toContain("%frontend developer%");

    const relevantBlankQuery = render(buildJobExplorerQueries(query({ q: "", sort: "relevant" }), now).page);
    expect(relevantBlankQuery.sql).toContain("ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
  });

  it("JOBS-newest-first (D-611): a query naming a company matches its own jobs and keeps them first", () => {
    const newest = render(buildJobExplorerQueries(query({ q: "Stripe" }), now).page);
    expect(newest.sql).toContain("ORDER BY (LOWER(c.name) LIKE ?) DESC, j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
    expect(newest.params).toContain("stripe%");

    const summary = render(buildJobExplorerQueries(query({ q: "Stripe" }), now).summary);
    expect(summary.sql).toContain("OR LOWER(c.name) LIKE ?");
    expect(summary.params).toContain("stripe%");

    const relevant = render(buildJobExplorerQueries(query({ q: "stripe", sort: "relevant" }), now).page);
    expect(relevant.sql).toContain("ORDER BY CASE WHEN LOWER(c.name) LIKE ? THEN 0 ELSE 1 END, ROW_NUMBER() OVER (PARTITION BY CASE WHEN LOWER(c.name) LIKE ? THEN 0 ELSE 1 END, j.companyId ORDER BY (LOWER(j.title) = ?) DESC");
    expect(relevant.params).toContain("stripe%");

    const shortExact = render(buildJobExplorerQueries(query({ q: "3M" }), now).summary);
    expect(shortExact.sql).toContain("OR LOWER(TRIM(c.name)) = ?");
    expect(shortExact.params).toContain("3m");

    const titleQuery = render(buildJobExplorerQueries(query({ q: "frontend developer" }), now).summary);
    expect(titleQuery.sql).not.toContain("LOWER(c.name) LIKE ?");
    expect(titleQuery.sql).not.toContain("LOWER(TRIM(c.name)) = ?");

    const mixedPlan = buildJobExplorerQueries(query({ q: "Stripe frontend engineer" }), now);
    const mixedPage = render(mixedPlan.page);
    expect(mixedPage.sql).toContain("ORDER BY (LOWER(c.name) LIKE ?) DESC, j.publishedAt IS NULL ASC");
    expect(mixedPage.params).toContain("%stripe%");
    const mixedSummary = render(mixedPlan.summary);
    expect(mixedSummary.sql).toContain("REGEXP_LIKE");
    expect(mixedSummary.params.some(value => typeof value === "string" && value.toLowerCase().includes("stripe"))).toBe(true);
  });

  it("SEARCH-employer-diversity (D-1270): the relevant page spreads results across employers, keeping the relevance tiers inside the round-robin", () => {
    const page = render(buildJobExplorerQueries(query({ q: "software engineer", sort: "relevant" }), now).page);
    expect(page.sql).toContain("ROW_NUMBER() OVER (PARTITION BY CASE WHEN 1 = 1 THEN 0 ELSE 1 END, j.companyId ORDER BY (LOWER(j.title) = ?) DESC");
    expect(page.sql).toContain("ROW_NUMBER() OVER (PARTITION BY CASE WHEN 1 = 1 THEN 0 ELSE 1 END ORDER BY (LOWER(j.title) = ?) DESC");
    // The default newest sort is unchanged.
    const newest = render(buildJobExplorerQueries(query({ q: "software engineer" }), now).page);
    expect(newest.sql).toContain("ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
  });

  it("SEARCH-employer-diversity (D-1270): interleaveEmployers spreads one employer's run across a 20-row page and a 50-row page", () => {
    const dominant = Array.from({ length: 20 }, (_, index) => ({ id: 1000 + index, companyId: 1 }));
    const others = [2, 3, 4, 5].flatMap(companyId => Array.from({ length: 20 }, (_, index) => ({ id: companyId * 100 + index, companyId })));
    const ranked = [...dominant, ...others];
    const all = interleaveEmployers(ranked);
    const countsOf = (rows: readonly { companyId: number }[]) => {
      const counts = new Map<number, number>();
      for (const row of rows) counts.set(row.companyId, (counts.get(row.companyId) ?? 0) + 1);
      return counts;
    };
    const first20 = all.slice(0, 20);
    expect(first20[0]?.id).toBe(1000);
    expect(Math.max(...countsOf(first20).values())).toBeLessThanOrEqual(Math.floor(20 * SEARCH_EMPLOYER_PAGE_CAP));
    expect(countsOf(first20).size).toBeGreaterThanOrEqual(5);
    const first50 = all.slice(0, 50);
    expect(Math.max(...countsOf(first50).values())).toBeLessThanOrEqual(Math.floor(50 * SEARCH_EMPLOYER_PAGE_CAP));
    expect(all).toHaveLength(ranked.length);
    expect(new Set(all.map(row => row.id)).size).toBe(ranked.length);
    // A diverse result keeps its order.
    expect(interleaveEmployers([1, 2, 3, 4, 5].map((companyId, index) => ({ id: 500 + index, companyId }))).map(row => row.id)).toEqual([500, 501, 502, 503, 504]);
  });

  it("JOBS-search-scale (section 4.4): indexed title queries use FULLTEXT MATCH AGAINST in boolean mode, phrase matches first", () => {
    const fe = render(buildJobExplorerQueries(query({ q: "frontend developer" }), now).summary);
    expect(fe.sql).toContain("MATCH(j.title) AGAINST (? IN BOOLEAN MODE)");
    expect(fe.params).toContain('+(frontend* "front end") +(developer* engineer* dev devops* "dev ops")');
    expect(fe.params).not.toContain("%frontend%");

    const relevant = render(buildJobExplorerQueries(query({ q: "frontend developer", sort: "relevant" }), now).page);
    expect(relevant.sql).toContain("MATCH(j.title) AGAINST (? IN BOOLEAN MODE) DESC, MATCH(j.title) AGAINST (? IN BOOLEAN MODE) DESC");
    expect(relevant.params).toContain('"frontend developer"');
  });

  it("JOBS-short-role-word-substring (D-961): short-word and stopword queries read whole-word title terms with reviewed synonyms", () => {
    const shortWord = render(buildJobExplorerQueries(query({ q: "sr frontend developer" }), now).summary);
    expect(shortWord.sql).not.toContain("MATCH(j.title)");
    expect(shortWord.sql).not.toContain("j.snippet LIKE ?");
    expect(shortWord.sql).toContain("REGEXP_LIKE");
    expect(shortWord.params).toEqual(expect.arrayContaining([
      jobTitleTermPattern("sr", "[:alnum:]"),
      jobTitleTermPattern("senior", "[:alnum:]"),
      jobTitleTermPattern("frontend", "[:alnum:]"),
      jobTitleTermPattern("engineer", "[:alnum:]"),
      jobTitleTermPattern("developer", "[:alnum:]"),
    ]));

    const sde = render(buildJobExplorerQueries(query({ q: "sde 2" }), now).summary);
    expect(sde.sql).not.toContain("MATCH(j.title)");
    expect(sde.params).toEqual(expect.arrayContaining([
      jobTitleTermPattern("software engineer", "[:alnum:]"),
      jobTitleTermPattern("software development engineer", "[:alnum:]"),
      jobTitleTermPattern("ii", "[:alnum:]"),
    ]));

    const srPm = render(buildJobExplorerQueries(query({ q: "sr product manager" }), now).summary);
    expect(srPm.sql).not.toContain("MATCH(j.title)");
    expect(srPm.params).toEqual(expect.arrayContaining([
      jobTitleTermPattern("senior", "[:alnum:]"),
      jobTitleTermPattern("pm", "[:alnum:]"),
      jobTitleTermPattern("product manager", "[:alnum:]"),
    ]));

    const stopword = render(buildJobExplorerQueries(query({ q: "manager with people" }), now).summary);
    expect(stopword.sql).not.toContain("MATCH(j.title)");
    expect(stopword.sql).not.toContain("j.snippet LIKE ?");
    expect(stopword.params).toEqual(expect.arrayContaining([
      jobTitleTermPattern("manager", "[:alnum:]"),
      jobTitleTermPattern("people", "[:alnum:]"),
    ]));
  });

  it.each([["day", "2026-12-01"], ["week", "2026-11-25"], ["month", "2026-11-02"]])("uses app-clock rolling %s dates, excluding null and future dates", (posted, day) => {
    const plan = buildJobExplorerQueries(query({ posted }), now);
    const summary = render(plan.summary);
    expect(summary.sql).toContain("j.publishedAt IS NOT NULL");
    expect(summary.sql).toContain("j.publishedAt >= ? AND j.publishedAt <= ?");
    expect(summary.params).toEqual([
      "onsite", "hybrid", "remote", "unknown",
      "full_time", "part_time", "contract", "temporary", "internship",
      new Date(`${day}T12:00:00.000Z`), now,
    ]);
    // The posted facet branches keep the same read as the filtered total, on the union read.
    const cutoffForWindow = new Date(`${day}T12:00:00.000Z`);
    expect(render(plan.facetUnion).params).toEqual([
      cutoffForWindow, now, cutoffForWindow, now, ...postedCutoffs,
    ]);
  });

  it("aggregates the full catalog before a bounded 50-job page with stable null-last sorting", () => {
    const plan = buildJobExplorerQueries(query({ offset: 350 }), now);
    for (const statement of [plan.summary, plan.locations, plan.companies, plan.industries, plan.facetUnion]) {
      expect(render(statement).sql).not.toMatch(/\bLIMIT\b/i);
    }
    expect(render(plan.page).sql).toContain("ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
    expect(render(plan.page).params).toEqual([50, 350]);
    expect(render(plan.page).sql).not.toMatch(/SELECT\s+(?:j\.)?\*/i);
  });

  it("D-755/D-452 (8): reads the newest source fetch time in the same summary scan", () => {
    const summary = render(buildJobExplorerQueries(query(), now).summary);
    expect(summary.sql).toContain("MAX(s.lastFetchedAt) AS `updated_at`");
    expect(summary.sql).not.toContain("GROUP BY");
  });

  it("PERF-jobs-results-latency: the job endpoint reads one eligible row by id without the search predicate", () => {
    const statement = render(buildJobByIdQuery(42));
    expect(statement.sql).toContain("j.id = ?");
    expect(statement.params).toEqual([42]);
    expect(statement.sql).toContain("j.closedAt IS NULL");
    expect(statement.sql).toContain("s.status = 'verified'");
    expect(statement.sql).toContain("c.status = 'listed'");
    expect(statement.sql).not.toMatch(/MATCH\(|LIKE|GROUP BY|JOIN \(/i);
  });
});

describe("job explorer store", () => {
  // BACKEND-39: a cached aggregate can be smaller than the offset a seeker is on once rows expire. That
  // used to throw "Invalid job search page" and become a 500 on the seeker's main path.
  it("answers an empty page when the offset is past a total that moved, instead of throwing", async () => {
    const test = fixture({ total: 10, rows: [row()] });
    const result = await test.store.results(query({ offset: 50 }));
    expect(result.jobs).toEqual([]);
    expect(result.total).toBe(10);
    expect(result.nextOffset).toBeNull();
  });

  it("parses full totals/facets, deduplicates locations, strips internal IDs and answers page presence from the snapshot's own set", async () => {
    const test = fixture({ total: 1234, rows: [row(), { ...row(2), publishedAt: null }], allPresent: [42] });
    const result = await test.store.results(query());
    expect(result.total).toBe(1234);
    expect(result.facets).toEqual({
      locations: { London: 1200 }, companies: [{ slug: "acme", name: "Acme", count: 1250 }],
      workModes: { hybrid: 1300 }, levels: { "7": 1400 }, functions: { [jobFunction]: 1500 },
      posted: { day: 1600, week: 1700, month: 1800 },
      employmentTypes: { full_time: 1900, contract: 1850 }, postedSalary: { posted: 2000 },
      referrer: { verified: 2100 }, industries: { Technology: 2200 },
    });
    const { companyId: _companyId, salaryMin: _min, salaryMax: _max, salaryCurrency: _currency, salaryPeriod: _period, ...baseJob } = row();
    expect(result.jobs[0]).toEqual({ ...baseJob, locations: ["London", "Paris"], publishedAt: "2026-12-01T12:00:00.000Z", referrerPresence: "present", postedSalary: { min: 100000, max: 140000, currency: "USD", period: "year" } });
    expect(result.jobs[0]).not.toHaveProperty("companyId");
    expect(result.jobs[0]).not.toHaveProperty("salaryMin");
    expect(result.jobs[0]).not.toHaveProperty("salaryCurrency");
    expect(result.jobs[1]?.publishedAt).toBeNull();
    expect(result.nextOffset).toBeNull();
    expect(test.readSnapshot).toHaveBeenCalledTimes(1);
    expect(test.execute).toHaveBeenCalledTimes(6);
    // JOBS-results-round-trips: one presence read answers the page too. The second one was the same set
    // filtered to the page's companies, and it cost two statements on a 96ms hop.
    expect(test.presentCompanyIdsAll).toHaveBeenCalledTimes(1);
    expect(test.presentCompanyIds).not.toHaveBeenCalled();
  });

  it("D-761: clamps a stored row over the 20-location contract instead of failing the page", async () => {
    const places = Array.from({ length: 23 }, (_, index) => `Place ${index + 1}`);
    const stored = JSON.stringify(places);
    const test = fixture({
      rows: [{ ...row(), locations: stored, workMode: "remote" }],
      locations: [{ locations: stored, workMode: "remote", count: 1 }],
      vocabulary: [{ locations: stored, workMode: "remote" }],
      filtered: ["workModes"],
    });
    const result = await test.store.results(query({ location: "India", workMode: "remote" }));
    expect(result.jobs[0]?.locations).toEqual(places.slice(0, 20));
    expect(Object.keys(result.facets.locations)).toHaveLength(20);
    expect(result.total).toBe(1);
  });

  it("PERF-jobs-results-latency: filtered scalar facets come from the single union read and their summary columns stay NULL", async () => {
    const test = fixture({ total: 7, filtered: ["workModes", "employmentTypes", "posted", "postedSalary", "referrer"] });
    const result = await test.store.results(query({ workMode: "hybrid", employmentType: "full_time", posted: "week", postedSalary: "posted", referrer: "verified" }));
    expect(test.execute).toHaveBeenCalledTimes(6);
    expect(result.facets.workModes).toEqual({ hybrid: 1300 });
    expect(result.facets.employmentTypes).toEqual({ full_time: 1900, contract: 1850 });
    expect(result.facets.posted).toEqual({ day: 1600, week: 1700, month: 1800 });
    expect(result.facets.postedSalary).toEqual({ posted: 2000 });
    expect(result.facets.referrer).toEqual({ verified: 2100 });
    expect(result.facets.levels).toEqual({ "7": 1400 });
    expect(result.facets.functions).toEqual({ [jobFunction]: 1500 });
  });

  it("maps unstated employment type and salary to null instead of inventing values (JOBS-filters-more)", async () => {
    const result = await fixture({ rows: [{ ...row(), employmentType: "unknown", salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null }] }).store.results(query());
    expect(result.jobs[0]?.employmentType).toBeNull();
    expect(result.jobs[0]?.postedSalary).toBeNull();
    const oneSided = await fixture({ rows: [{ ...row(), salaryMax: null, salaryPeriod: null }] }).store.results(query());
    expect(oneSided.jobs[0]?.postedSalary).toEqual({ min: 100000, max: null, currency: "USD", period: null });
  });

  it("FIRSTVISIT-location-facets: reads each distinct location list once and offers one option per place", () => {
    const statement = render(buildJobExplorerQueries(query(), now).locations).sql;
    expect(statement).toContain("ANY_VALUE(j.locations) AS locations");
    expect(statement).toContain("GROUP BY SHA2(j.locations, 256), j.workMode");
    expect(statement).not.toContain("JSON_TABLE");
  });

  it("FIRSTVISIT-location-facets: groups spellings of one place, counts each job once and drops placeholders", async () => {
    const test = fixture({
      locations: [
        { locations: '["Dublin, IE"]', workMode: "onsite", count: 3 },
        { locations: '["Dublin, Ireland","LOCATION"]', workMode: "hybrid", count: "2" },
        { locations: '["LOCATION"]', workMode: "onsite", count: 4 },
        { locations: '["Bengaluru","Bangalore, India"]', workMode: "remote", count: 5 },
      ],
    });
    const { locations } = (await test.store.results(query())).facets;
    expect(Object.keys(locations).some(label => /location/i.test(label))).toBe(false);
    const dublin = Object.entries(locations).filter(([label]) => label.startsWith("Dublin"));
    expect(dublin).toHaveLength(1);
    expect(dublin[0]?.[1]).toBe(5);
    expect(Object.entries(locations).filter(([label]) => label.startsWith("Bengaluru"))).toEqual([["Bengaluru, Karnataka, India", 5]]);
    expect(locations.India).toBeUndefined();
  });

  it("JOBS-full-read: keeps the last full read on the served job row so the page can derive validThrough", async () => {
    const lastFullReadAt = new Date("2026-12-02T09:00:00.000Z");
    const result = await fixture({ rows: [{ ...row(), lastFullReadAt }] }).store.results(query());
    expect(result.jobs[0]?.lastFullReadAt).toBe("2026-12-02T09:00:00.000Z");
  });

  it("uses none when no joined verified referrer exists and permits a genuine empty catalog", async () => {
    expect((await fixture().store.results(query())).jobs[0]?.referrerPresence).toBe("none");
    const empty = fixture({ total: 0, rows: [], facets: [[], [], [], [], [], [], [], [], [], []] });
    expect(await empty.store.results(query())).toEqual({
      jobs: [], total: 0,
      facets: {
        locations: {}, companies: [], workModes: {}, levels: {}, functions: {},
        posted: { day: 0, week: 0, month: 0 }, employmentTypes: {},
        postedSalary: { posted: 0 }, referrer: { verified: 0 }, industries: {},
      },
      nextOffset: null,
    });
    expect(empty.presentCompanyIds).not.toHaveBeenCalled();
  });

  it("resolves hierarchy inside the snapshot before totals, facets and the bounded page", async () => {
    const test = fixture({ vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }], rows: [{ ...row(), locations: '["Bengaluru"]' }] });
    const result = await test.store.results(query({ location: "Karnataka" }));
    expect(result.jobs[0]?.locations).toEqual(["Bengaluru"]);
    expect(result.total).toBe(1);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement));
    expect(statements[0]?.sql).toContain("SELECT DISTINCT j.locations");
    expect(statements[0]?.sql).not.toContain("LIMIT");
    expect(statements[1]?.params).toEqual(expect.arrayContaining(["hybrid", '["Bengaluru"]']));
    expect(statements.at(-1)?.params).toEqual(["hybrid", '["Bengaluru"]', 50, 0]);
    expect(test.readSnapshot).toHaveBeenCalledTimes(1);
  });

  it("D-441: ranks jobs in the chosen place first without filtering the rest out", async () => {
    const test = fixture({ vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }], rows: [{ ...row(), locations: '["Bengaluru"]' }] });
    const result = await test.store.results(query({ q: "engineer", loc: "Karnataka" }));
    expect(result.total).toBe(1);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement));
    expect(statements[0]?.sql).toContain("SELECT DISTINCT j.locations");
    const page = statements.at(-1);
    expect(page?.sql).toContain("ORDER BY CASE WHEN");
    expect(page?.sql).toContain("THEN 0 ELSE 1 END");
    // The place is an ordering key only: the page WHERE keeps every eligible job.
    expect(page?.sql.split("ORDER BY")[0]).not.toContain("j.locations IN");
    expect(page?.params).toEqual(expect.arrayContaining(["hybrid", '["Bengaluru"]']));
  });

  it("D-441/D-728: with loc, returns the location-matched count and per-job locationMatch without filtering the page", async () => {
    const test = fixture({
      total: 2,
      vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }, { locations: '["London"]', workMode: "hybrid" }],
      rows: [
        { ...row(1), locations: '["Bengaluru"]', locationMatch: 1 },
        { ...row(2), locations: '["London"]', locationMatch: 0 },
      ],
      summary: { ...summaryRowFor(2, DEFAULT_FACETS(), new Set()), location_total: 1 },
    });
    const result = await test.store.results(query({ q: "engineer", loc: "Karnataka" }));
    expect(result.total).toBe(2);
    expect(result.locationTotal).toBe(1);
    expect(result.jobs.map(job => job.locationMatch)).toEqual([true, false]);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement));
    expect(statements[1]?.sql).toContain("AS `location_total`");
    const page = statements.at(-1);
    expect(page?.sql).toContain("AS locationMatch");
    expect(page?.sql.split("ORDER BY")[0]).not.toContain("j.locations IN");
  });

  it("D-441/D-728: without loc, omits locationTotal and locationMatch", async () => {
    const result = await fixture().store.results(query({ q: "engineer" }));
    expect(result.locationTotal).toBeUndefined();
    expect(result.jobs[0]?.locationMatch).toBeUndefined();
  });

  it("D-755/D-452 (8): returns the newest source fetch time from the same snapshot and omits it when no source has one", async () => {
    const timed = fixture({ summary: { ...summaryRowFor(1, DEFAULT_FACETS(), new Set()), updated_at: "2026-12-19 14:40:00" } });
    const result = await timed.store.results(query());
    expect(result.updatedAt).toBe("2026-12-19T14:40:00Z");
    expect(timed.execute).toHaveBeenCalledTimes(6);
    const untimed = fixture({ summary: { ...summaryRowFor(1, DEFAULT_FACETS(), new Set()), updated_at: null } });
    const plain = await untimed.store.results(query());
    expect("updatedAt" in plain).toBe(false);
  });

  it("D-755: a cached aggregate keeps the snapshot's updatedAt", async () => {
    const pageReply = [[row(1)], []];
    const aggregates = aggregateReplies(1);
    aggregates[0] = [[{ ...summaryRowFor(1, DEFAULT_FACETS(), new Set()), updated_at: "2026-12-19 14:40:00" }], []];
    const replies = [...aggregates, pageReply, pageReply];
    let next = 0;
    const execute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const database: JobExplorerDatabase = {
      readSnapshot: read => read({
        execute,
        presentCompanyIds: vi.fn(async () => new Set<number>()),
        presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
      }),
    };
    const store = createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver });
    const first = await store.results(query({ q: "engineer" }));
    const second = await store.results(query({ q: "engineer", sort: "relevant" }));
    expect(first.updatedAt).toBe("2026-12-19T14:40:00Z");
    expect(second.updatedAt).toBe("2026-12-19T14:40:00Z");
    expect(execute).toHaveBeenCalledTimes(7);
  });

  it("JOBS-results-round-trips: a cached aggregate carries the presence set, so a warm read makes no presence read", async () => {
    const pageReply = [[row()], []];
    const aggregates = aggregateReplies(1);
    aggregates[0] = [[{ ...summaryRowFor(1, DEFAULT_FACETS(), new Set([42])), updated_at: "2026-12-19 14:40:00" }], []];
    // Five aggregate statements, then one page read per search: the cold one and the warm one.
    const replies = [...aggregates, pageReply, pageReply];
    let next = 0;
    const execute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const presentCompanyIds = vi.fn(async () => new Set<number>());
    const presentCompanyIdsAll = vi.fn(async () => new Set<number>([42]));
    const database: JobExplorerDatabase = {
      readSnapshot: read => read({ execute, presentCompanyIds, presentCompanyIdsAll }),
    };
    const store = createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver });
    const cold = await store.results(query({ q: "engineer" }));
    const warm = await store.results(query({ q: "engineer", sort: "relevant" }));
    // The same verdict from one read, cold and warm: the page asks the set the count was taken with.
    expect(cold.jobs[0]?.referrerPresence).toBe("present");
    expect(warm.jobs[0]?.referrerPresence).toBe("present");
    expect(presentCompanyIdsAll).toHaveBeenCalledTimes(1);
    expect(presentCompanyIds).not.toHaveBeenCalled();
    expect(execute).toHaveBeenCalledTimes(7);
  });

  it("D-773: forgives a clear company-name typo when the literal search finds no jobs", async () => {
    const stripeRow = { ...row(1), companySlug: "stripe", companyName: "Stripe", title: "Engineer" };
    const replies = [
      ...aggregateReplies(0), [[], []],
      [[{ slug: "stripe", name: "Stripe" }], []],
      ...aggregateReplies(725), [[stripeRow], []],
    ];
    let next = 0;
    const execute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const database: JobExplorerDatabase = {
      readSnapshot: read => read({
        execute,
        presentCompanyIds: vi.fn(async () => new Set<number>()),
        presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
      }),
    };
    const store = createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver });
    const result = await store.results(query({ q: "stirpe" }));
    expect(result.correctedQuery).toBe("Stripe");
    expect(result.total).toBe(725);
    expect(result.jobs[0]?.companyName).toBe("Stripe");
    expect(execute).toHaveBeenCalledTimes(13);
    const correctedSummary = render(execute.mock.calls[7]![0] as SQL);
    expect(correctedSummary.sql).toContain("LOWER(c.name) LIKE ?");
    expect(correctedSummary.params).toContain("stripe%");
  });

  it("D-773: exact=1 skips the correction and returns the literal empty result", async () => {
    const replies = [...aggregateReplies(0), [[], []]];
    let next = 0;
    const execute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const database: JobExplorerDatabase = {
      readSnapshot: read => read({
        execute,
        presentCompanyIds: vi.fn(async () => new Set<number>()),
        presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
      }),
    };
    const store = createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver });
    const result = await store.results(query({ q: "stirpe", exact: "1" }));
    expect(result.total).toBe(0);
    expect(result.correctedQuery).toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(6);
  });

  it("D-773: a query that already matches jobs or names a company is not corrected", async () => {
    const matched = fixture({ total: 1, rows: [row()] });
    const result = await matched.store.results(query({ q: "stripe" }));
    expect(result.correctedQuery).toBeUndefined();
    expect(matched.execute).toHaveBeenCalledTimes(6);
    const title = fixture({ total: 0, rows: [] });
    const titleResult = await title.store.results(query({ q: "engineer" }));
    expect(titleResult.correctedQuery).toBeUndefined();
    expect(title.execute).toHaveBeenCalledTimes(6);
  });

  it("D-835: forgives a clear typo beside role words and searches the company's name with those words", async () => {
    const stripeRow = { ...row(1), companySlug: "stripe", companyName: "Stripe", title: "Software Engineer" };
    const replies = [
      ...aggregateReplies(0), [[], []],
      [[{ slug: "stripe", name: "Stripe" }], []],
      ...aggregateReplies(50), [[stripeRow], []],
    ];
    let next = 0;
    const execute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const database: JobExplorerDatabase = {
      readSnapshot: read => read({
        execute,
        presentCompanyIds: vi.fn(async () => new Set<number>()),
        presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
      }),
    };
    const store = createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver });
    const result = await store.results(query({ q: "stirpe software engineer" }));
    expect(result.correctedQuery).toBe("Stripe software engineer");
    expect(result.total).toBe(50);
    expect(result.jobs[0]?.companyName).toBe("Stripe");
    expect(execute).toHaveBeenCalledTimes(13);
    // The corrected read searches the directory name and keeps the typed role words.
    const correctedSummary = render(execute.mock.calls[7]![0] as SQL);
    const correctedParams = correctedSummary.params.join(" ").toLowerCase();
    expect(correctedParams).toContain("stripe");
    expect(correctedParams).toContain("software");
  });

  it("D-835: exact=1 skips the correction for a mixed query, and a listed company it names is never corrected", async () => {
    const exact = fixture({ total: 0, rows: [] });
    const literal = await exact.store.results(query({ q: "stirpe software engineer", exact: "1" }));
    expect(literal.total).toBe(0);
    expect(literal.correctedQuery).toBeUndefined();
    expect(exact.execute).toHaveBeenCalledTimes(6);
    // Stripe is a listed company with no accountant job: the literal empty answer stays, never another company.
    const replies = [...aggregateReplies(0), [[], []], [[{ slug: "stripe", name: "Stripe" }], []]];
    let next = 0;
    const execute = vi.fn(async (): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const store = createJobExplorerStore({
      database: async () => ({ readSnapshot: reader => reader({
        execute,
        presentCompanyIds: vi.fn(async () => new Set<number>()),
        presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
      }) }),
      now: () => now,
      places: async () => placeResolver,
    });
    const named = await store.results(query({ q: "stripe accountant" }));
    expect(named.total).toBe(0);
    expect(named.correctedQuery).toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(7);
  });

  function storeWithReplies(replies: object[]) {
    let next = 0;
    const execute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const database: JobExplorerDatabase = {
      readSnapshot: read => read({
        execute,
        presentCompanyIds: vi.fn(async () => new Set<number>()),
        presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
      }),
    };
    return { store: createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver }), execute };
  }

  it.each([
    ["sofware engineer", "software engineer", 3638],
    ["software enginer", "software engineer", 3638],
    ["enginer", "engineer", 11874],
    ["product manger", "product manager", 1279],
    ["develper", "developer", 11874],
    ["recruter", "recruiter", 271],
  ])("SEARCH-role-typos: %j answers %j jobs with correctedQuery", async (typed, corrected, total) => {
    const softwareRow = { ...row(1), companySlug: "stripe", companyName: "Stripe", title: "Software Engineer" };
    const replies = [
      ...aggregateReplies(0), [[], []],
      [[{ slug: "stripe", name: "Stripe" }], []],
      ...aggregateReplies(total), [[softwareRow], []],
    ];
    const { store, execute } = storeWithReplies(replies);
    const result = await store.results(query({ q: typed }));
    expect(result.correctedQuery).toBe(corrected);
    expect(result.total).toBe(total);
    expect(result.jobs[0]?.title).toBe("Software Engineer");
    expect(execute).toHaveBeenCalledTimes(13);
    const correctedParams = render(execute.mock.calls[7]![0] as SQL).params.join(" ").toLowerCase();
    for (const word of corrected.split(" ")) expect(correctedParams).toContain(word);
  });

  it.each([
    ["project managr", "project manager", 349],
    ["project manger", "project manager", 349],
  ])("SEARCH-manger-typo: %j answers %j jobs with correctedQuery and no Manger split", async (typed, corrected, total) => {
    const managerRow = { ...row(1), companySlug: "acme", companyName: "Acme", title: "Project Manager" };
    const replies = [
      ...aggregateReplies(0), [[], []],
      [[{ slug: "stripe", name: "Stripe" }], []],
      ...aggregateReplies(total), [[managerRow], []],
    ];
    const { store } = storeWithReplies(replies);
    const input = jobsResultsQuerySchema.parse({ q: typed });
    const result = await store.results(input);
    expect(result.correctedQuery).toBe(corrected);
    expect(result.total).toBe(total);
    expect(result.jobs[0]?.title).toBe("Project Manager");
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
  });

  it("SEARCH-manger-typo: the controls project manager and project stay literal", async () => {
    const managerRow = { ...row(1), companySlug: "acme", companyName: "Acme", title: "Project Manager" };
    const literal = storeWithReplies([...aggregateReplies(349), [[managerRow], []]]);
    const exact = await literal.store.results(jobsResultsQuerySchema.parse({ q: "project manager" }));
    expect(exact.total).toBe(349);
    expect(exact.correctedQuery).toBeUndefined();
    expect(literal.execute).toHaveBeenCalledTimes(6);
    const project = storeWithReplies([...aggregateReplies(693), [[managerRow], []]]);
    const plain = await project.store.results(jobsResultsQuerySchema.parse({ q: "project" }));
    expect(plain.total).toBe(693);
    expect(plain.correctedQuery).toBeUndefined();
    expect(project.execute).toHaveBeenCalledTimes(6);
  });

  it("SEARCH-manger-typo: sales manger corrects over the two literal typo titles", async () => {
    const typoRow = { ...row(1), companySlug: "paytm", companyName: "Paytm", title: "Area Sales Manger" };
    const managerRow = { ...row(2), companySlug: "acme", companyName: "Acme", title: "Sales Manager" };
    const replies = [
      ...aggregateReplies(2), [[typoRow], []],
      [[{ slug: "stripe", name: "Stripe" }], []],
      ...aggregateReplies(829), [[managerRow], []],
    ];
    const { store, execute } = storeWithReplies(replies);
    const result = await store.results(jobsResultsQuerySchema.parse({ q: "sales manger" }));
    expect(result.correctedQuery).toBe("sales manager");
    expect(result.total).toBe(829);
    expect(result.jobs[0]?.title).toBe("Sales Manager");
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(13);
    const correctedParams = render(execute.mock.calls[7]![0] as SQL).params.join(" ").toLowerCase();
    expect(correctedParams).toContain("sales");
    expect(correctedParams).toContain("manager");
  });

  it("SEARCH-manger-typo: a literal answer not smaller than the corrected one stays literal", async () => {
    const typoRow = { ...row(1), companySlug: "paytm", companyName: "Paytm", title: "Area Sales Manger" };
    const managerRow = { ...row(2), companySlug: "acme", companyName: "Acme", title: "Sales Manager" };
    const replies = [
      ...aggregateReplies(5), [[typoRow], []],
      [[{ slug: "stripe", name: "Stripe" }], []],
      ...aggregateReplies(2), [[managerRow], []],
    ];
    const { store, execute } = storeWithReplies(replies);
    const result = await store.results(jobsResultsQuerySchema.parse({ q: "sales manger" }));
    expect(result.correctedQuery).toBeUndefined();
    expect(result.total).toBe(5);
    expect(result.jobs[0]?.title).toBe("Area Sales Manger");
    expect(execute).toHaveBeenCalledTimes(13);
  });

  it("SEARCH-role-typos: stirpe enginer corrects both the company and the role word", async () => {
    const stripeRow = { ...row(1), companySlug: "stripe", companyName: "Stripe", title: "Software Engineer" };
    const replies = [
      ...aggregateReplies(0), [[], []],
      [[{ slug: "stripe", name: "Stripe" }], []],
      ...aggregateReplies(157), [[stripeRow], []],
    ];
    const { store, execute } = storeWithReplies(replies);
    const result = await store.results(query({ q: "stirpe enginer" }));
    expect(result.correctedQuery).toBe("Stripe engineer");
    expect(result.total).toBe(157);
    expect(execute).toHaveBeenCalledTimes(13);
    const correctedParams = render(execute.mock.calls[7]![0] as SQL).params.join(" ").toLowerCase();
    expect(correctedParams).toContain("stripe");
    expect(correctedParams).toContain("engineer");
  });

  it.each(["desiner", "desiger"])("SEARCH-role-typo-company-match: %j corrects the role word, not the Deliveroo prefix match", async typed => {
    const designerRow = { ...row(1), companySlug: "block", companyName: "Block", title: "Designer" };
    const replies = [
      ...aggregateReplies(0), [[], []],
      [[{ slug: "deliveroo", name: "Deliveroo" }, { slug: "stripe", name: "Stripe" }], []],
      ...aggregateReplies(1175), [[designerRow], []],
    ];
    const { store } = storeWithReplies(replies);
    const input = jobsResultsQuerySchema.parse({ q: typed });
    const result = await store.results(input);
    expect(result.correctedQuery).toBe("designer");
    expect(result.total).toBe(1175);
    expect(result.jobs[0]?.title).toBe("Designer");
  });

  it("SEARCH-role-typo-company-match: ux desiner corrects the role word instead of becoming Deliveroo ux", async () => {
    const uxRow = { ...row(1), companySlug: "act", companyName: "Act", title: "UX Designer" };
    const replies = [
      ...aggregateReplies(0), [[], []],
      [[{ slug: "deliveroo", name: "Deliveroo" }, { slug: "stripe", name: "Stripe" }], []],
      ...aggregateReplies(339), [[uxRow], []],
    ];
    const { store } = storeWithReplies(replies);
    const input = jobsResultsQuerySchema.parse({ q: "ux desiner" });
    const result = await store.results(input);
    expect(result.correctedQuery).toBe("ux designer");
    expect(result.total).toBe(339);
  });

  it("SEARCH-role-typos: exact=1 returns the literal empty result and a non-typo query stays unchanged", async () => {
    const exact = storeWithReplies([...aggregateReplies(0), [[], []]]);
    const literal = await exact.store.results(query({ q: "sofware engineer", exact: "1" }));
    expect(literal.total).toBe(0);
    expect(literal.correctedQuery).toBeUndefined();
    expect(exact.execute).toHaveBeenCalledTimes(6);
    const plain = storeWithReplies([...aggregateReplies(0), [[], []]]);
    const unchanged = await plain.store.results(query({ q: "engineer" }));
    expect(unchanged.total).toBe(0);
    expect(unchanged.correctedQuery).toBeUndefined();
    expect(plain.execute).toHaveBeenCalledTimes(6);
  });

  it("D-773: a listed company with no jobs and a far-off typo stay unchanged", async () => {
    const replies = [...aggregateReplies(0), [[], []], [[{ slug: "acme", name: "Acme" }], []]];
    let next = 0;
    const execute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const database: JobExplorerDatabase = {
      readSnapshot: read => read({
        execute,
        presentCompanyIds: vi.fn(async () => new Set<number>()),
        presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
      }),
    };
    const store = createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver });
    const exactName = await store.results(query({ q: "acme" }));
    expect(exactName.total).toBe(0);
    expect(exactName.correctedQuery).toBeUndefined();
    expect(execute).toHaveBeenCalledTimes(7);
    const farReplies = [...aggregateReplies(0), [[], []], [[{ slug: "stripe", name: "Stripe" }], []]];
    let farNext = 0;
    const farExecute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = farReplies[farNext++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const farDatabase: JobExplorerDatabase = {
      readSnapshot: read => read({
        execute: farExecute,
        presentCompanyIds: vi.fn(async () => new Set<number>()),
        presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
      }),
    };
    const farStore = createJobExplorerStore({ database: async () => farDatabase, now: () => now, places: async () => placeResolver });
    const far = await farStore.results(query({ q: "zzzzzz" }));
    expect(far.total).toBe(0);
    expect(far.correctedQuery).toBeUndefined();
    expect(farExecute).toHaveBeenCalledTimes(7);
  });

  it.each(pages)("computes nextOffset at offset %i without a 200-candidate cap", async (offset, total, expected) => {
    const test = fixture({ total, rows: Array.from({ length: 50 }, (_, index) => row(index + 1)) });
    expect((await test.store.results(query({ offset }))).nextOffset).toBe(expected);
  });

  it.each(["2026-12-01 12:00:00", "2026-12-01 12:00:00.123456"])("parses raw MySQL UTC timestamps from the installed driver's string output: %s", async publishedAt => {
    const result = await fixture({ rows: [{ ...row(), publishedAt }] }).store.results(query());
    expect(result.jobs[0]?.publishedAt).toBe(publishedAt.includes(".") ? "2026-12-01T12:00:00.123456Z" : "2026-12-01T12:00:00Z");
  });

  it("throws an explicit unavailable error instead of returning an empty catalog without a database", async () => {
    const store = createJobExplorerStore({ database: async () => null });
    await expect(store.results(query())).rejects.toBeInstanceOf(JobExplorerUnavailableError);
  });

  it.each([
    { rows: [{ ...row(), applyUrl: "javascript:alert(1)" }] },
    { rows: [{ ...row(), applyUrl: "https://user:secret@acme.example/job" }] },
    { rows: [{ ...row(), locations: "broken-json" }] },
    { rows: [{ ...row(), publishedAt: "2026-02-30 12:00:00" }] },
    { rows: [{ ...row(), publishedAt: "2026-12-01 24:00:00" }] },
    { rows: [{ ...row(), publishedAt: "not-a-date" }] },
    { rows: [{ ...row(), email: "private@example.test" }] },
    { rows: [{ ...row(), employmentType: "freelance" }] },
    { rows: [{ ...row(), salaryCurrency: "usd" }] },
    { rows: [{ ...row(), salaryPeriod: "week" }] },
    { rows: [{ ...row(), salaryMin: -5 }] },
    { summary: { ...summaryRowFor(1, DEFAULT_FACETS(), new Set()), total: "NaN" } },
    { summary: { ...summaryRowFor(1, DEFAULT_FACETS(), new Set()), posted_day: "NaN" } },
    { summary: { ...summaryRowFor(1, DEFAULT_FACETS(), new Set()), work_hybrid: null } },
    { locations: [{ locations: '["London"]', workMode: "hybrid", count: "NaN" }] },
    { locations: [{ locations: "broken-json", workMode: "hybrid", count: 1 }] },
    { locations: [{ value: "London", count: 1 }] },
    { companies: [{ slug: "acme", name: "Acme", count: "NaN" }] },
    { union: [{ facet: "workModes", a: "flying", b: "", count: 1 }] },
    { union: [{ facet: "levels", a: "7", b: "unexpected", count: 1 }] },
    { union: [{ facet: "levels", a: "7", b: "", count: 1 }, { facet: "levels", a: "7", b: "", count: 2 }] },
    { union: [{ facet: "levels", a: "7", b: "", count: "NaN" }] },
    { industries: [{ value: "", count: 1 }] },
  ])("rejects malformed or unsafe persisted output rather than hiding it as zero jobs", async options => {
    await expect(fixture(options).store.results(query())).rejects.toThrow();
  });

  it.each([
    { filtered: ["posted"] },
    { filtered: ["referrer"] },
    { filtered: ["postedSalary"] },
  ])("rejects a missing or incomplete filtered union facet ($filtered)", async ({ filtered }) => {
    const filteredSet = new Set(filtered);
    const test = fixture({
      filtered,
      summary: summaryRowFor(1, DEFAULT_FACETS(), filteredSet),
      union: unionRowsFor(DEFAULT_FACETS(), filteredSet).filter(row => !filteredSet.has((row as { facet: string }).facet)),
    });
    const queryInput: Record<string, string> = {};
    if (filtered.includes("workModes")) queryInput.workMode = "hybrid";
    if (filtered.includes("posted")) queryInput.posted = "week";
    if (filtered.includes("referrer")) queryInput.referrer = "verified";
    if (filtered.includes("employmentTypes")) queryInput.employmentType = "full_time";
    if (filtered.includes("postedSalary")) queryInput.postedSalary = "posted";
    await expect(test.store.results(query(queryInput))).rejects.toThrow();
  });

  it("propagates query failures and validates inputs before opening a snapshot", async () => {
    const database = vi.fn(async (): Promise<JobExplorerDatabase> => { throw new Error("SQL unavailable"); });
    const store = createJobExplorerStore({ database });
    await expect(store.results(query())).rejects.toThrow("SQL unavailable");
    database.mockClear();
    await expect(store.results({ ...query(), offset: -1 })).rejects.toThrow();
    expect(database).not.toHaveBeenCalled();
  });

  it("declares one repeatable-read, read-only snapshot established by its first SELECT", () => {
    expect(JOB_EXPLORER_SNAPSHOT_CONFIG).toEqual({ isolationLevel: "repeatable read", accessMode: "read only" });
  });

  it("the installed driver emits valid read-only transaction SQL rather than incompatible combined options", async () => {
    const pool = createPool({ host: "127.0.0.1", user: "unused", connectionLimit: 1 });
    class TransactionStatements extends MySql2Session {
      statements(config: MySqlTransactionConfig) {
        return { isolation: this.getSetTransactionSQL(config), start: this.getStartTransactionSQL(config) };
      }
    }
    try {
      const statements = new TransactionStatements(pool, new MySqlDialect(), undefined, { mode: "default" })
        .statements(JOB_EXPLORER_SNAPSHOT_CONFIG);
      expect(statements.isolation && render(statements.isolation)).toMatchObject({ sql: "set transaction isolation level repeatable read", params: [] });
      expect(statements.start && render(statements.start)).toMatchObject({ sql: "start transaction read only", params: [] });
    } finally {
      await pool.end();
    }
  });

  it("passes the snapshot configuration to the existing DB connection and runs the combined aggregate and the page there", async () => {
    // JOBS-results-round-trips (31 Dec 2026): the store defines executeAggregates on the snapshot it builds, so
    // through the store the five aggregate sets come from ONE statement - this test pins the hop count production
    // actually takes, not the five-read fallback (which the direct-database tests below still cover).
    const combined = vi.fn(async (statement: SQL): Promise<object> => {
      if (render(statement).sql.includes("UNION ALL")) {
        return [[{ kind: "summary", payload: summaryRowFor(0, DEFAULT_FACETS(), new Set()), n: 0 }], []];
      }
      return [[], []];
    });
    const transaction = vi.fn(async <T>(read: (tx: object) => Promise<T>) => read({
      execute: combined,
      // presentCompanyIdsAll runs a read-only Drizzle select in the same snapshot; empty domains short-circuit it.
      select: () => ({ from: async () => [] }),
    }));
    connection.getDb.mockResolvedValue({ transaction });
    await expect(createJobExplorerStore({ now: () => now, places: async () => placeResolver }).results(query())).resolves.toMatchObject({ total: 0, jobs: [] });
    expect(transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), JOB_EXPLORER_SNAPSHOT_CONFIG);
    // One combined aggregate statement and one page read: seven database round trips became fewer, and the count
    // is the assertion because the round trip is what the route spends its latency on.
    expect(combined).toHaveBeenCalledTimes(2);
    const statements = combined.mock.calls.map(([statement]) => render(statement as SQL).sql);
    expect(statements.filter(sql => sql.includes("UNION ALL"))).toHaveLength(1);
    connection.getDb.mockResolvedValue(null);
    await expect(createJobExplorerStore().results(query())).rejects.toBeInstanceOf(JobExplorerUnavailableError);
  });

  it("does not turn an executor failure into an empty catalog or retry outside the snapshot", async () => {
    const execute = vi.fn(async (_statement: SQL): Promise<object> => { throw new Error("SQL connection lost"); });
    const presentCompanyIds = vi.fn(async (): Promise<ReadonlySet<number>> => new Set());
    const presentCompanyIdsAll = vi.fn(async (): Promise<ReadonlySet<number>> => new Set());
    const database: JobExplorerDatabase = { readSnapshot: read => read({ execute, presentCompanyIds, presentCompanyIdsAll }) };
    await expect(createJobExplorerStore({ database: async () => database, places: async () => placeResolver }).results(query())).rejects.toThrow("SQL connection lost");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(presentCompanyIds).not.toHaveBeenCalled();
  });

  it("caches each normalized query's total and facets for 60 s while the page stays fresh (JOBS-search-scale section 4.4)", async () => {
    const pageReply = [[row(1)], []];
    const unfiltered = aggregateReplies(321);
    const filteredReplies = aggregateReplies(321, DEFAULT_FACETS(), new Set(["employmentTypes"]));
    const replies = [...unfiltered, pageReply, pageReply, ...filteredReplies, pageReply, ...unfiltered, pageReply];
    let next = 0;
    const execute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const presentCompanyIds = vi.fn(async (_ids: readonly number[]): Promise<ReadonlySet<number>> => new Set());
    const presentCompanyIdsAll = vi.fn(async (): Promise<ReadonlySet<number>> => new Set());
    const database: JobExplorerDatabase = { readSnapshot: read => read({ execute, presentCompanyIds, presentCompanyIdsAll }) };
    const clock = { at: now.getTime() };
    const store = createJobExplorerStore({ database: async () => database, now: () => new Date(clock.at), places: async () => placeResolver });

    const first = await store.results(query({ q: "engineer" }));
    expect(execute).toHaveBeenCalledTimes(6);
    expect(first.total).toBe(321);

    // Same normalized query at another sort/offset: aggregates come from cache, the page is read fresh.
    const second = await store.results(query({ q: "engineer", sort: "relevant", offset: 50 }));
    expect(execute).toHaveBeenCalledTimes(7);
    expect(second.total).toBe(first.total);
    expect(second.facets).toEqual(first.facets);
    expect(render(execute.mock.calls[6]![0] as SQL).sql).toContain("LIMIT ? OFFSET ?");

    // A new filter (employment type) is a different normalized query: its aggregates are read again.
    const filtered = await store.results(query({ q: "engineer", employmentType: "full_time" }));
    expect(filtered.total).toBe(321);
    expect(execute).toHaveBeenCalledTimes(13);

    // After 60 s the same query reads the aggregates again.
    clock.at += JOB_EXPLORER_FACET_CACHE_TTL_MS;
    const refreshed = await store.results(query({ q: "engineer" }));
    expect(execute).toHaveBeenCalledTimes(19);
    expect(refreshed.total).toBe(321);
  });

  it("keeps the cached presence set for a referrer-filtered page so total, facets and page agree", async () => {
    const test = fixture({ total: 1, rows: [row()], allPresent: [42], pages: 2, filtered: ["referrer"] });
    const filtered = query({ referrer: "verified" });
    const first = await test.store.results(filtered);
    expect(first.total).toBe(1);
    expect(test.presentCompanyIdsAll).toHaveBeenCalledTimes(1);
    expect(test.execute).toHaveBeenCalledTimes(6);
    const firstPage = render(test.execute.mock.calls[5]![0] as SQL);
    expect(firstPage.params).toEqual([42, 50, 0]);
    const second = await test.store.results(filtered);
    expect(second.total).toBe(1);
    expect(test.presentCompanyIdsAll).toHaveBeenCalledTimes(1);
    expect(test.execute).toHaveBeenCalledTimes(7);
    expect(render(test.execute.mock.calls[6]![0] as SQL).params).toEqual([42, 50, 0]);
  });

  it("D-761: the single-job read clamps the same oversized row", async () => {
    const places = Array.from({ length: 23 }, (_, index) => `Place ${index + 1}`);
    const execute = vi.fn(async (_statement: SQL): Promise<object> => [[{ ...row(), locations: JSON.stringify(places) }], []]);
    const snapshot: JobExplorerSnapshot = { execute, presentCompanyIds: vi.fn(async () => new Set<number>()), presentCompanyIdsAll: vi.fn(async () => new Set<number>()) };
    const store = createJobExplorerStore({ database: async () => ({ readSnapshot: read => read(snapshot) }) });
    expect((await store.job(1))?.locations).toEqual(places.slice(0, 20));
  });

  it("JOBS-full-read: the single-job read carries the last full read for the job page's validThrough", async () => {
    const lastFullReadAt = new Date("2026-12-02T09:00:00.000Z");
    const execute = vi.fn(async (_statement: SQL): Promise<object> => [[{ ...row(), lastFullReadAt }], []]);
    const snapshot: JobExplorerSnapshot = { execute, presentCompanyIds: vi.fn(async () => new Set<number>()), presentCompanyIdsAll: vi.fn(async () => new Set<number>()) };
    const store = createJobExplorerStore({ database: async () => ({ readSnapshot: read => read(snapshot) }) });
    expect((await store.job(1))?.lastFullReadAt).toBe("2026-12-02T09:00:00.000Z");
  });

  it("PERF-jobs-results-latency: the job endpoint reads one row with the minimal predicate and its presence once", async () => {
    const execute = vi.fn(async (_statement: SQL): Promise<object> => [[row()], []]);
    const presentCompanyIds = vi.fn(async (_ids: readonly number[]): Promise<ReadonlySet<number>> => new Set([42]));
    const snapshot: JobExplorerSnapshot = { execute, presentCompanyIds, presentCompanyIdsAll: vi.fn(async () => new Set<number>()) };
    const database: JobExplorerDatabase = { readSnapshot: read => read(snapshot) };
    const store = createJobExplorerStore({ database: async () => database });
    const job = await store.job(1);
    expect(job).toMatchObject({ id: 1, referrerPresence: "present" });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(presentCompanyIds).toHaveBeenCalledExactlyOnceWith([42]);
    const statement = render(execute.mock.calls[0]![0] as SQL);
    expect(statement.sql).toContain("j.id = ?");
    expect(statement.params).toEqual([1]);
    expect(statement.sql).not.toMatch(/MATCH\(|LIKE/);
  });
});

/** D-771: replies for a company-search-word query — the company-match checks, then the six catalog reads. */
function companySearchFixture(options: {
  checks?: string[][];
  listed?: Array<{ slug: string; name: string }>;
  listedAfter?: number;
  vocabulary?: object[];
  filtered?: string[];
  total?: number;
  rows?: object[];
  facets?: object[][];
  pages?: number;
  places?: JobPlaceResolver;
  discover?: (query: string) => Promise<{ companies: readonly { name: string }[] }>;
} = {}) {
  const facets = options.facets ?? DEFAULT_FACETS();
  const filtered = new Set(options.filtered ?? []);
  const checks = (options.checks ?? []).map(names => [names.map(name => ({ name })), []]);
  const listedAt = options.listedAfter ?? checks.length;
  const replies: object[] = [
    ...checks.slice(0, listedAt),
    ...(options.listed ? [[options.listed, []]] : []),
    ...checks.slice(listedAt),
    ...(options.vocabulary ? [[options.vocabulary, []]] : []),
    ...aggregateReplies(options.total ?? 1, facets, filtered),
    ...Array.from({ length: options.pages ?? 1 }, () => [options.rows ?? [row()], []]),
  ];
  let index = 0;
  const execute = vi.fn(async (_statement: SQL): Promise<object> => {
    const reply = replies[index++];
    if (!reply) throw new Error("Unexpected SQL read");
    return reply;
  });
  const snapshot: JobExplorerSnapshot = {
    execute,
    presentCompanyIds: vi.fn(async () => new Set<number>()),
    presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
  };
  const database: JobExplorerDatabase = { readSnapshot: read => read(snapshot) };
  const store = createJobExplorerStore({ database: async () => database, now: () => now, places: async () => options.places ?? placeResolver, discover: options.discover ?? (async () => ({ companies: [] })) });
  return { store, execute };
}

describe("JOBS-company-careers-query (D-771): a company name plus careers or jobs", () => {
  it.each([
    ["stripe careers", "Stripe", "stripe"],
    ["stripe jobs", "Stripe", "stripe"],
    ["jobs at stripe", "Stripe", "stripe"],
    ["careers at stripe", "Stripe", "stripe"],
    ["google careers", "Google", "google"],
    ["amazon jobs", "Amazon", "amazon"],
  ] as const)("%j searches %j so the company's own jobs lead, newest first", async (typed, companyName, company) => {
    const test = companySearchFixture({ checks: [[], [companyName]] });
    // D-783: the kept words name a listed company, so the job-search word stripper reads the listed
    // companies and leaves the D-771 company-search-word strip in charge.
    test.execute.mockResolvedValueOnce([[{ slug: company, name: companyName }], []]);
    await test.store.results(query({ q: typed }));
    expect(render(test.execute.mock.calls[0]![0] as SQL).sql).toContain("FROM companies c WHERE c.status = 'listed'");
    // The whole query names no company; the stripped words name the company.
    const wholeCheck = render(test.execute.mock.calls[1]![0] as SQL);
    expect(wholeCheck.sql).toContain("FROM companies c");
    expect(wholeCheck.sql).toContain("c.status = 'listed'");
    expect(wholeCheck.params).toContain(`${typed.toLowerCase()}%`);
    const strippedCheck = render(test.execute.mock.calls[2]![0] as SQL);
    expect(strippedCheck.params).toContain(`${company}%`);
    // The six catalog reads search the stripped words, not the typed company-search word.
    const summary = render(test.execute.mock.calls[3]![0] as SQL);
    expect(summary.params).toContain(`${company}%`);
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
    const page = render(test.execute.mock.calls[8]![0] as SQL);
    expect(page.sql).toContain("ORDER BY (LOWER(c.name) LIKE ?) DESC, j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
    expect(page.params).toContain(`${company}%`);
    expect(page.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
  });

  it.each([
    ["stripe job", "Stripe", "stripe"],
    ["stripe job openings", "Stripe", "stripe"],
    ["google job", "Google", "google"],
    ["google job openings", "Google", "google"],
    ["jobs for stripe", "Stripe", "stripe"],
  ] as const)("D-870: %j searches %j so the company's own jobs lead, newest first", async (typed, companyName, company) => {
    const test = companySearchFixture({ checks: [[], [companyName]] });
    test.execute.mockResolvedValueOnce([[{ slug: company, name: companyName }], []]);
    const result = await test.store.results(query({ q: typed }));
    expect(result.total).toBe(1);
    const wholeCheck = render(test.execute.mock.calls[1]![0] as SQL);
    expect(wholeCheck.params).toContain(`${typed.toLowerCase()}%`);
    const strippedCheck = render(test.execute.mock.calls[2]![0] as SQL);
    expect(strippedCheck.params).toContain(`${company}%`);
    const summary = render(test.execute.mock.calls[3]![0] as SQL);
    expect(summary.params).toContain(`${company}%`);
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
    const page = render(test.execute.mock.calls[8]![0] as SQL);
    expect(page.params).toContain(`${company}%`);
    expect(page.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
  });

  it.each([
    ["work at stripe", "Stripe", "stripe"],
    ["working at stripe", "Stripe", "stripe"],
  ] as const)("D-870: %j searches %j so the company's own jobs lead, newest first", async (typed, companyName, company) => {
    const test = companySearchFixture({ checks: [[], [companyName]] });
    await test.store.results(query({ q: typed }));
    expect(test.execute).toHaveBeenCalledTimes(8);
    const wholeCheck = render(test.execute.mock.calls[0]![0] as SQL);
    expect(wholeCheck.params).toContain(`${typed.toLowerCase()}%`);
    const strippedCheck = render(test.execute.mock.calls[1]![0] as SQL);
    expect(strippedCheck.params).toContain(`${company}%`);
    const summary = render(test.execute.mock.calls[2]![0] as SQL);
    expect(summary.params).toContain(`${company}%`);
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
    const page = render(test.execute.mock.calls[7]![0] as SQL);
    expect(page.params).toContain(`${company}%`);
    expect(page.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
  });

  it("D-870: never strips a leading work word that is part of a company's own name", async () => {
    const test = companySearchFixture({ checks: [[], ["Stripe Work"]] });
    await test.store.results(query({ q: "work at stripe" }));
    expect(test.execute).toHaveBeenCalledTimes(8);
    const summary = render(test.execute.mock.calls[2]![0] as SQL);
    expect(summary.params).toContain("work at stripe%");
    expect(summary.params).not.toContain("stripe%");
  });

  it("a company whose own name contains jobs or careers still matches the whole query", async () => {
    const test = companySearchFixture({ checks: [["Stripe Jobs"]] });
    test.execute.mockResolvedValueOnce([[{ slug: "stripe-jobs", name: "Stripe Jobs" }], []]);
    await test.store.results(query({ q: "stripe jobs" }));
    // The listed company names the whole query (D-783); D-771's whole-query check keeps the typed words.
    expect(test.execute).toHaveBeenCalledTimes(8);
    const summary = render(test.execute.mock.calls[2]![0] as SQL);
    expect(summary.params).toContain("stripe jobs%");
    expect(summary.params).not.toContain("stripe%");
  });

  it("never strips a word that is part of a company's own name", async () => {
    const test = companySearchFixture({ checks: [[], ["Stripe Jobs"]] });
    test.execute.mockResolvedValueOnce([[{ slug: "stripe-jobs", name: "Stripe Jobs" }], []]);
    await test.store.results(query({ q: "jobs at stripe" }));
    expect(test.execute).toHaveBeenCalledTimes(9);
    const summary = render(test.execute.mock.calls[3]![0] as SQL);
    expect(summary.params).toContain("jobs at stripe%");
    expect(summary.params).not.toContain("stripe%");
  });

  it("a query with no listed company match strips the job word (D-783)", async () => {
    const test = companySearchFixture();
    test.execute.mockResolvedValueOnce([[{ slug: "acme", name: "Acme" }], []]);
    const result = await test.store.results(query({ q: "unknownco careers" }));
    expect(result.splitQuery).toBe("unknownco");
    expect(test.execute).toHaveBeenCalledTimes(7);
    const summary = render(test.execute.mock.calls[1]![0] as SQL);
    expect(summary.params).toContain("unknownco%");
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes("unknownco careers"))).toBe(false);
  });

  it.each(["jobs", "careers"])("answers a bare %j as the unfiltered list unless a company has that name (D-955)", async typed => {
    const test = companySearchFixture();
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: typed }));
    expect(result.splitBareJobQuery).toBe(true);
    expect(test.execute).toHaveBeenCalledTimes(7);
    const wholeCheck = render(test.execute.mock.calls[0]![0] as SQL);
    expect(wholeCheck.sql).toContain("FROM companies c WHERE c.status = 'listed'");
    expect(wholeCheck.params).toContain(typed.toLowerCase());
  });

  it("D-783: a title query plus careers strips the job-search word", async () => {
    const test = companySearchFixture();
    test.execute.mockResolvedValueOnce([[{ slug: "acme", name: "Acme" }], []]);
    const result = await test.store.results(query({ q: "software engineer careers" }));
    expect(result.splitQuery).toBe("software engineer");
    expect(test.execute).toHaveBeenCalledTimes(7);
    const summary = render(test.execute.mock.calls[1]![0] as SQL);
    expect(summary.params).not.toContain("software engineer careers%");
    expect(summary.params.some(value => typeof value === "string" && /software/i.test(value))).toBe(true);
  });

  it("answers Remote roles as the Remote work-mode list (D-777; the D-758 preset is unchanged)", async () => {
    const test = companySearchFixture({ filtered: ["workModes"] });
    const result = await test.store.results(query({ q: "Remote roles" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => String(param).toLowerCase().includes("remote roles")))).toBe(true);
  });

  it("a query with no company-search word is unchanged", async () => {
    const test = companySearchFixture();
    await test.store.results(query({ q: "stripe" }));
    expect(test.execute).toHaveBeenCalledTimes(6);
    const summary = render(test.execute.mock.calls[0]![0] as SQL);
    expect(summary.params).toContain("stripe%");
  });

  it("keeps filters, sort and page unchanged when it strips the company-search word", async () => {
    const test = companySearchFixture({ checks: [[], ["Stripe"]], filtered: ["workModes"], total: 100 });
    test.execute.mockResolvedValueOnce([[{ slug: "stripe", name: "Stripe" }], []]);
    await test.store.results(query({ q: "stripe careers", workMode: "remote", sort: "relevant", offset: 50 }));
    const summary = render(test.execute.mock.calls[3]![0] as SQL);
    expect(summary.sql).toContain("j.workMode = ?");
    expect(summary.params).toContain("remote");
    const page = render(test.execute.mock.calls[8]![0] as SQL);
    expect(page.sql).toContain("ORDER BY CASE WHEN LOWER(c.name) LIKE ? THEN 0 ELSE 1 END, ROW_NUMBER() OVER (PARTITION BY CASE WHEN LOWER(c.name) LIKE ? THEN 0 ELSE 1 END, j.companyId ORDER BY (LOWER(j.title) = ?) DESC");
    expect(page.params).toEqual(expect.arrayContaining(["stripe%", "stripe", 50, 50]));
  });

  it("keeps the resolved words for a cached page so a second sort reads no company check again", async () => {
    const test = companySearchFixture({ checks: [[], ["Stripe"]], pages: 2, total: 100 });
    test.execute.mockResolvedValueOnce([[{ slug: "stripe", name: "Stripe" }], []]);
    await test.store.results(query({ q: "stripe careers" }));
    expect(test.execute).toHaveBeenCalledTimes(9);
    test.execute.mockResolvedValueOnce([[{ slug: "stripe", name: "Stripe" }], []]);
    await test.store.results(query({ q: "stripe careers", sort: "relevant", offset: 50 }));
    expect(test.execute).toHaveBeenCalledTimes(11);
    const page = render(test.execute.mock.calls[10]![0] as SQL);
    expect(page.params).toContain("stripe%");
    expect(page.params).not.toContain("stripe careers%");
    // The cached page keeps this request's offset, not the first request's.
    expect(page.params).toEqual(expect.arrayContaining([50, 50]));
  });
});

describe("SEARCH-role-at-company (D-790): engineer at stripe searches engineer + stripe", () => {
  it.each([
    ["engineer at stripe", "%stripe%", "%engineer%"],
    ["designer at stripe", "%stripe%", "%designer%"],
    ["engineer at openai", "%openai%", "%engineer%"],
  ] as const)("%j drops the connector at from the company words and title terms", async (typed, companyPattern, titlePattern) => {
    const test = companySearchFixture();
    await test.store.results(query({ q: typed }));
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const summary = statements[0]!;
    const company = companyPattern.slice(1, -1);
    const titleTerm = titlePattern.slice(1, -1);
    expect(summary.params).toContain(jobTitleTermPattern(company, "[:alnum:]", true));
    expect(summary.params).toContain(jobTitleTermPattern(titleTerm, "[:alnum:]"));
    expect(summary.params.some(param => typeof param === "string" && param.toLowerCase() === "%at%")).toBe(false);
    const page = statements[statements.length - 1]!;
    expect(page.sql).toContain("ORDER BY (LOWER(c.name) LIKE ?) DESC");
    expect(page.params).toContain(companyPattern);
  });

  it("keeps the whole-query match first and the query without at unchanged", async () => {
    const withAt = companySearchFixture();
    await withAt.store.results(query({ q: "engineer at stripe" }));
    const plain = companySearchFixture();
    await plain.store.results(query({ q: "engineer stripe" }));
    const withAtSummary = render(withAt.execute.mock.calls[0]![0] as SQL);
    const plainSummary = render(plain.execute.mock.calls[0]![0] as SQL);
    // D-961: the short "at" query reads the same whole-word terms as the plain query (engineer + stripe).
    expect(withAtSummary.sql).not.toContain("MATCH(j.title)");
    expect(withAtSummary.params).toContain(jobTitleTermPattern("engineer", "[:alnum:]"));
    expect(withAtSummary.params).toContain(jobTitleTermPattern("stripe", "[:alnum:]", true));
    const mentionsStripe = (params: readonly unknown[]) => params.some(param => typeof param === "string" && param.toLowerCase().includes("stripe"));
    expect(mentionsStripe(plainSummary.params)).toBe(true);
    expect(withAtSummary.params.some(param => typeof param === "string" && param.toLowerCase() === "%at%")).toBe(false);
  });

  it("never strips at from a company name or a query with no role word", async () => {
    const atAndT = companySearchFixture();
    await atAndT.store.results(query({ q: "engineer at AT&T" }));
    const atAndTSummary = render(atAndT.execute.mock.calls[0]![0] as SQL);
    expect(atAndTSummary.params).toContain(jobTitleTermPattern("at", "[:alnum:]", true));
    expect(atAndTSummary.params).toContain(jobTitleTermPattern("t", "[:alnum:]"));
    // "jobs at stripe" keeps D-765's company-search-word path (no job-title word, so it resolves the company):
    // D-783's job-word stripper reads the listed companies, sees Stripe in the kept words, and leaves the
    // query to the company-search-word path.
    const jobsAt = companySearchFixture({ checks: [[], ["Stripe"]] });
    jobsAt.execute.mockResolvedValueOnce([[{ slug: "stripe", name: "Stripe" }], []]);
    const result = await jobsAt.store.results(query({ q: "jobs at stripe" }));
    expect(result.splitQuery).toBeUndefined();
    expect(jobsAt.execute).toHaveBeenCalledTimes(9);
  });
});

describe("SEARCH-jobs-at-company-place-alias (D-843): jobs at <company> when the name is also a place alias", () => {
  const companyPlaceResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
      { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
      { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
    ],
    places: [
      { kind: "country", id: 1, name: "Bulgaria", asciiName: "Bulgaria", aliases: ["Bulgaria", "BG"], countryCode: "BG", population: 6_500_000 },
      { kind: "country", id: 2, name: "United States", asciiName: "United States", aliases: ["United States", "US"], countryCode: "US", population: 330_000_000 },
      { kind: "region", id: 10, name: "Sofia City", asciiName: "Sofia City", aliases: [], countryCode: "BG", regionCode: "BG.22", population: 0 },
      { kind: "region", id: 11, name: "Arizona", asciiName: "Arizona", aliases: [], countryCode: "US", regionCode: "US.AZ", population: 0 },
      { kind: "city", id: 200, name: "Sofia", asciiName: "Sofia", aliases: ["sofi"], countryCode: "BG", regionCode: "BG.22", population: 1_200_000, latitude: 42.7, longitude: 23.3, featureCode: "PPL" },
      { kind: "city", id: 201, name: "Phoenix", asciiName: "Phoenix", aliases: [], countryCode: "US", regionCode: "US.AZ", population: 1_600_000, latitude: 33.45, longitude: -112.07, featureCode: "PPL" },
    ],
  })));

  it.each([
    ["jobs at sofi", "SoFi", "sofi"],
    ["careers at sofi", "SoFi", "sofi"],
    ["jobs at snyk", "Snyk", "snyk"],
    ["jobs at vanta", "Vanta", "vanta"],
    ["jobs at zeta", "Zeta", "zeta"],
    ["jobs at google", "Google", "google"],
  ] as const)("%j searches %j so the company's own jobs lead, not the place alias", async (typed, companyName, company) => {
    const test = companySearchFixture({
      checks: [[], [companyName], [], [companyName]],
      listed: [{ slug: company, name: companyName }],
      listedAfter: 2,
      total: 67,
      places: companyPlaceResolver,
    });
    const result = await test.store.results(query({ q: typed }));
    expect(result.total).toBe(67);
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    // The summary read (after the two pre-check reads, the D-783 listed read and the two resolve reads) searches the company name.
    const summary = render(test.execute.mock.calls[5]![0] as SQL);
    expect(summary.params).toContain(`${company}%`);
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
    const page = render(test.execute.mock.calls[10]![0] as SQL);
    expect(page.sql).toContain("ORDER BY (LOWER(c.name) LIKE ?) DESC, j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
    expect(page.params).toContain(`${company}%`);
  });

  it.each([
    ["jobs for sofi", "SoFi", "sofi"],
    ["jobs for google", "Google", "google"],
  ] as const)("D-870: %j searches %j so the company's own jobs lead, not the place alias", async (typed, companyName, company) => {
    const test = companySearchFixture({
      checks: [[], [companyName], [], [companyName]],
      listed: [{ slug: company, name: companyName }],
      listedAfter: 2,
      total: 67,
      places: companyPlaceResolver,
    });
    const result = await test.store.results(query({ q: typed }));
    expect(result.total).toBe(67);
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    const summary = render(test.execute.mock.calls[5]![0] as SQL);
    expect(summary.params).toContain(`${company}%`);
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
    const page = render(test.execute.mock.calls[10]![0] as SQL);
    expect(page.params).toContain(`${company}%`);
  });

  it.each([
    ["work at sofi", "SoFi", "sofi"],
    ["working at sofi", "SoFi", "sofi"],
    ["work at google", "Google", "google"],
    ["working at google", "Google", "google"],
  ] as const)("D-870: %j searches %j so the company's own jobs lead, not the place alias", async (typed, companyName, company) => {
    const test = companySearchFixture({
      checks: [[], [companyName], [], [companyName]],
      total: 67,
      places: companyPlaceResolver,
    });
    const result = await test.store.results(query({ q: typed }));
    expect(result.total).toBe(67);
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    const summary = render(test.execute.mock.calls[4]![0] as SQL);
    expect(summary.params).toContain(`${company}%`);
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
    const page = render(test.execute.mock.calls[9]![0] as SQL);
    expect(page.params).toContain(`${company}%`);
  });

  it("keeps jobs in phoenix as the Phoenix place, not the Phoenix company", async () => {
    const test = fixture({ total: 256, vocabulary: [{ locations: '["Phoenix"]', workMode: "hybrid" }], places: companyPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "jobs in phoenix" }));
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitLocation).toBe("phoenix");
    expect(result.splitQuery).toBeUndefined();
  });

  it("keeps jobs at stripe, stripe careers, sofi jobs, remote jobs and jobs in bengaluru unchanged", async () => {
    const jobsAtStripe = companySearchFixture({ checks: [[], ["Stripe"]] });
    jobsAtStripe.execute.mockResolvedValueOnce([[{ slug: "stripe", name: "Stripe" }], []]);
    const stripe = await jobsAtStripe.store.results(query({ q: "jobs at stripe" }));
    expect(stripe.splitQuery).toBeUndefined();
    expect(stripe.splitLocation).toBeUndefined();
    const sofiJobs = companySearchFixture({ checks: [[], ["SoFi"]] });
    sofiJobs.execute.mockResolvedValueOnce([[{ slug: "sofi", name: "SoFi" }], []]);
    const sofi = await sofiJobs.store.results(query({ q: "sofi jobs" }));
    expect(sofi.splitQuery).toBeUndefined();
    expect(sofi.splitLocation).toBeUndefined();
    const remoteFacets = DEFAULT_FACETS();
    remoteFacets[2] = [{ value: "remote", count: 10 }];
    const remote = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets });
    const remoteResult = await remote.store.results(query({ q: "remote jobs" }));
    expect(remoteResult.splitWorkMode).toBe("remote");
    const placeOnly = fixture({ total: 908, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    placeOnly.execute.mockResolvedValueOnce([[], []]);
    const jobsIn = await placeOnly.store.results(query({ q: "jobs in bengaluru" }));
    expect(jobsIn.splitPlaceOnly).toBe(true);
    expect(jobsIn.splitLocation).toBe("bengaluru");
  });
});

describe("SEARCH-role-company-place-alias (D-868): role + company when the name is also a place alias", () => {
  const companyPlaceResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
      { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
      { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
    ],
    places: [
      { kind: "country", id: 1, name: "Bulgaria", asciiName: "Bulgaria", aliases: ["Bulgaria", "BG"], countryCode: "BG", population: 6_500_000 },
      { kind: "country", id: 2, name: "United States", asciiName: "United States", aliases: ["United States", "US"], countryCode: "US", population: 330_000_000 },
      { kind: "region", id: 10, name: "Sofia City", asciiName: "Sofia City", aliases: [], countryCode: "BG", regionCode: "BG.22", population: 0 },
      { kind: "region", id: 11, name: "Arizona", asciiName: "Arizona", aliases: [], countryCode: "US", regionCode: "US.AZ", population: 0 },
      { kind: "city", id: 200, name: "Sofia", asciiName: "Sofia", aliases: ["sofi"], countryCode: "BG", regionCode: "BG.22", population: 1_200_000, latitude: 42.7, longitude: 23.3, featureCode: "PPL" },
      { kind: "city", id: 201, name: "Phoenix", asciiName: "Phoenix", aliases: [], countryCode: "US", regionCode: "US.AZ", population: 1_600_000, latitude: 33.45, longitude: -112.07, featureCode: "PPL" },
    ],
  })));

  it.each([
    ["sofi engineer", "sofi", "SoFi"],
    ["engineer sofi", "sofi", "SoFi"],
    ["sofi software engineer", "sofi", "SoFi"],
    ["software engineer sofi", "sofi", "SoFi"],
    ["engineer at sofi", "sofi", "SoFi"],
    ["software engineer at sofi", "sofi", "SoFi"],
    ["engineer in sofi", "sofi", "SoFi"],
    ["engineer at snyk", "snyk", "Snyk"],
    ["engineer at vanta", "vanta", "Vanta"],
    ["engineer at zeta", "zeta", "Zeta"],
    ["engineer at google", "google", "Google"],
  ] as const)("%j searches %j's matching jobs with no splitLocation", async (typed, company, companyName) => {
    const test = companySearchFixture({ checks: [[companyName]], total: 67, places: companyPlaceResolver });
    const result = await test.store.results(query({ q: typed }));
    expect(result.total).toBe(67);
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    const summary = render(test.execute.mock.calls[1]![0] as SQL);
    expect(summary.params).toContain(jobTitleTermPattern(company, "[:alnum:]", true));
    const page = render(test.execute.mock.calls[6]![0] as SQL);
    expect(page.sql).toContain("ORDER BY (LOWER(c.name) LIKE ?) DESC, j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
    expect(page.params).toContain(`%${company}%`);
  });

  it("keeps engineer in phoenix as the Phoenix place, not the Phoenix company", async () => {
    const test = fixture({ total: 112, vocabulary: [{ locations: '["Phoenix"]', workMode: "hybrid" }], places: companyPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "engineer in phoenix" }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("phoenix");
  });

  it("keeps jobs in phoenix as the Phoenix place and jobs at sofi as the company", async () => {
    const phoenix = fixture({ total: 256, vocabulary: [{ locations: '["Phoenix"]', workMode: "hybrid" }], places: companyPlaceResolver });
    phoenix.execute.mockResolvedValueOnce([[], []]);
    const jobsInPhoenix = await phoenix.store.results(query({ q: "jobs in phoenix" }));
    expect(jobsInPhoenix.splitPlaceOnly).toBe(true);
    expect(jobsInPhoenix.splitLocation).toBe("phoenix");
    const jobsAtSofi = companySearchFixture({ checks: [[], ["SoFi"], [], ["SoFi"]], listed: [{ slug: "sofi", name: "SoFi" }], listedAfter: 2, total: 67, places: companyPlaceResolver });
    const sofi = await jobsAtSofi.store.results(query({ q: "jobs at sofi" }));
    expect(sofi.splitLocation).toBeUndefined();
    expect(sofi.splitQuery).toBeUndefined();
  });
});

describe("SEARCH-in-company-query (D-896): 'jobs/engineer in <listed company>' reads the company", () => {
  it.each([
    ["jobs in stripe", "Stripe", "stripe", 725],
    ["jobs in microsoft", "Microsoft", "microsoft", 7],
    ["jobs in amazon", "Amazon", "amazon", 5],
    ["jobs in openai", "OpenAI", "openai", 906],
    ["jobs in google", "Google", "google", 4],
    ["jobs in sofi", "SoFi", "sofi", 67],
  ] as const)("%j reads %j with no place split", async (typed, companyName, company, total) => {
    const test = companySearchFixture({
      checks: [[companyName], [], [companyName]],
      listed: [{ slug: company, name: companyName }],
      listedAfter: 1,
      total,
    });
    const result = await test.store.results(query({ q: typed }));
    expect(result.total).toBe(total);
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    expect(test.execute).toHaveBeenCalledTimes(10);
    const helper = render(test.execute.mock.calls[0]![0] as SQL);
    expect(helper.sql).toContain("FROM companies c WHERE c.status = 'listed'");
    expect(helper.sql).toContain("SELECT c.name AS name");
    expect(helper.params).toContain(`${company}%`);
    // D-783 still reads the listed companies after the new lookup; D-771's two checks follow it.
    expect(render(test.execute.mock.calls[1]![0] as SQL).sql).toContain("SELECT c.slug AS slug, c.name AS name");
    const summary = render(test.execute.mock.calls[4]![0] as SQL);
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes(company))).toBe(true);
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
  });

  it("engineer in stripe reads the engineer at stripe query and keeps no split", async () => {
    const test = companySearchFixture({ checks: [["Stripe"]], total: 157 });
    const result = await test.store.results(query({ q: "engineer in stripe" }));
    expect(result.total).toBe(157);
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    expect(test.execute).toHaveBeenCalledTimes(7);
    expect(render(test.execute.mock.calls[0]![0] as SQL).params).toContain("stripe%");
    const summary = render(test.execute.mock.calls[1]![0] as SQL);
    expect(summary.params).toContain(jobTitleTermPattern("engineer", "[:alnum:]"));
    expect(summary.params).toContain(jobTitleTermPattern("stripe", "[:alnum:]", true));
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase() === "%engineer in stripe%")).toBe(false);
  });

  it("keeps jobs in phoenix, bengaluru and london and engineer in phoenix as places", async () => {
    for (const [typed, place, label] of [
      ["jobs in phoenix", "phoenix", "Phoenix"],
      ["jobs in bengaluru", "bengaluru", "Bengaluru"],
      ["jobs in london", "london", "London"],
    ] as const) {
      const test = fixture({ total: 1, vocabulary: [{ locations: JSON.stringify([label]), workMode: "hybrid" }] });
      test.execute.mockResolvedValueOnce([[], []]);
      const result = await test.store.results(query({ q: typed }));
      expect(result.splitPlaceOnly, typed).toBe(true);
      expect(result.splitLocation, typed).toBe(place);
      // The prepended whole-company read is the first SQL read, so no company-name lookup ran first.
      expect(render(test.execute.mock.calls[0]![0] as SQL).sql).toContain("SELECT c.id AS id");
    }
    const engineer = fixture({ total: 112, vocabulary: [{ locations: '["Phoenix"]', workMode: "hybrid" }] });
    engineer.execute.mockResolvedValueOnce([[], []]);
    const result = await engineer.store.results(query({ q: "engineer in phoenix" }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("phoenix");
  });

  it("keeps D-868's engineer in sofi as the company", async () => {
    const test = companySearchFixture({ checks: [["SoFi"]], total: 67 });
    const result = await test.store.results(query({ q: "engineer in sofi" }));
    expect(result.total).toBe(67);
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    expect(render(test.execute.mock.calls[0]![0] as SQL).params).toContain("sofi%");
  });
});

describe("SEARCH-remote-prefix-query (D-772): a leading remote becomes the Remote work mode", () => {
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };

  it("searches the remaining words with the Remote work mode and names the split in the response", async () => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "remote data analyst" }));
    expect(result.splitQuery).toBe("data analyst");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.total).toBe(10);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => String(param).includes("remote data analyst")))).toBe(true);
    expect(statements.some(statement => statement.params.some(param => /data/.test(String(param)) && /analyst/.test(String(param))))).toBe(true);
  });

  it("keeps an explicit work mode or place as typed", async () => {
    const hybrid = fixture({ total: 10, filtered: ["workModes"] });
    const kept = await hybrid.store.results(query({ q: "remote data analyst", workMode: "hybrid" }));
    expect(kept.splitQuery).toBeUndefined();
    expect(kept.splitWorkMode).toBeUndefined();
    const placed = fixture({ total: 10, vocabulary: [{ locations: '["London"]', workMode: "hybrid" }] });
    const located = await placed.store.results(query({ q: "remote data analyst", location: "London" }));
    expect(located.splitQuery).toBeUndefined();
    expect(located.splitWorkMode).toBeUndefined();
  });

  it("lets a typed remote win over the connection's country default (locDefault=1)", async () => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "remote data analyst", location: "India", locDefault: "1" }));
    expect(result.splitQuery).toBe("data analyst");
    expect(result.splitWorkMode).toBe("remote");
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
  });
});

describe("SEARCH-remote-jobs-query (D-777): bare remote-job phrases search the Remote work mode only", () => {
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };

  it.each(["remote jobs", "remote roles", "remote work", "Remote roles"])("D-777: q=%j searches the Remote work mode with splitWorkMode and no splitQuery", async q => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(10);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => String(param).toLowerCase().includes("remote jobs") || String(param).toLowerCase().includes("remote work")))).toBe(true);
  });

  it("D-777: keeps an explicit work mode or place as typed", async () => {
    const hybrid = companySearchFixture({ checks: [[], []], filtered: ["workModes"], total: 10 });
    const kept = await hybrid.store.results(query({ q: "remote jobs", workMode: "hybrid" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitQuery).toBeUndefined();
    const placed = companySearchFixture({ checks: [[], []], vocabulary: [{ locations: '["London"]', workMode: "hybrid" }], total: 10 });
    const located = await placed.store.results(query({ q: "remote jobs", location: "London" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitQuery).toBeUndefined();
  });

  it("D-777: lets remote jobs win over the connection's country default (locDefault=1)", async () => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "remote jobs", location: "India", locDefault: "1" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
  });
});

describe("SEARCH-work-from-home-query (D-796): work-from-home phrases search the Remote work mode", () => {
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };

  it.each(["work from home", "wfh", "work from anywhere", "work from home jobs", "wfh jobs", "remote work from home"])("D-796: q=%j searches the Remote work mode with splitWorkMode and no splitQuery", async q => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(10);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /work from home|wfh/i.test(String(param))))).toBe(true);
  });

  it.each([
    ["work from home engineer", "engineer"],
    ["wfh engineer", "engineer"],
    ["work from home data analyst", "data analyst"],
  ] as const)("D-796: q=%j searches %j with the Remote work mode", async (q, words) => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBe(words);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /work from home|wfh/i.test(String(param))))).toBe(true);
    expect(statements.some(statement => statement.params.some(param => words.split(" ").every(word => String(param).toLowerCase().includes(word))))).toBe(true);
  });

  it("D-796: keeps an explicit work mode or place as typed", async () => {
    const hybrid = companySearchFixture({ filtered: ["workModes"], total: 10 });
    const kept = await hybrid.store.results(query({ q: "work from home", workMode: "hybrid" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitQuery).toBeUndefined();
    const placed = companySearchFixture({ vocabulary: [{ locations: '["London"]', workMode: "hybrid" }], total: 10 });
    const located = await placed.store.results(query({ q: "work from home", location: "London" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitQuery).toBeUndefined();
  });

  it("D-796: lets the phrase win over the connection's country default (locDefault=1)", async () => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "work from home", location: "India", locDefault: "1" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
  });
});

describe("JOBS-remote-in-place (D-798): a leading remote phrase followed by a place is the Remote work mode in that place", () => {
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };

  it.each([
    ["remote in india", "india", '["India"]'],
    ["remote jobs in india", "india", '["India"]'],
    ["remote in bengaluru", "bengaluru", '["Bengaluru"]'],
  ] as const)("q=%j applies the Remote work mode and the Location filter %j with no title words", async (q, place, stored) => {
    const test = fixture({ total: 10, vocabulary: [{ locations: stored, workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(10);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => String(param).toLowerCase().includes("remote in") || String(param).toLowerCase().includes("remote jobs in")))).toBe(true);
  });

  it.each([
    ["remote in the uk", "remote in uk", "uk", '["UK"]'],
    ["remote jobs in the uk", "remote jobs in uk", "uk", '["UK"]'],
    ["remote in the united states", "remote in united states", "united states", '["United States"]'],
    ["remote jobs in the united states", "remote jobs in united states", "united states", '["United States"]'],
  ] as const)("D-837: %j answers the same Remote jobs as %j with splitLocation %j", async (q, explicitQ, place, stored) => {
    const options = () => ({ total: 10, vocabulary: [{ locations: stored, workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const splitTest = fixture(options());
    const split = await splitTest.store.results(query({ q }));
    const explicitTest = fixture(options());
    const explicit = await explicitTest.store.results(query({ q: explicitQ }));
    expect(split.splitWorkMode).toBe("remote");
    expect(split.splitLocation).toBe(place);
    expect(split.splitQuery).toBeUndefined();
    expect(explicit.splitWorkMode).toBe("remote");
    expect(explicit.splitLocation).toBe(place);
    expect(explicit.splitQuery).toBeUndefined();
    expect(split.total).toBe(explicit.total);
    const splitStatements = splitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const explicitStatements = explicitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(splitStatements).toEqual(explicitStatements);
  });

  it("D-837: keeps the gazetteer's own \"the\" name for remote in the netherlands", async () => {
    const test = fixture({ total: 38, vocabulary: [{ locations: '["The Netherlands"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "remote in the netherlands" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("the netherlands");
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(38);
  });

  it("keeps remote engineer in india as today's D-772 + D-770 split (q engineer, Remote, location india)", async () => {
    const test = fixture({ total: 23, vocabulary: [{ locations: '["India"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "remote engineer in india" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("india");
    expect(result.total).toBe(23);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes('["India"]'))).toBe(true);
  });

  it("keeps an explicit work mode or place as typed", async () => {
    const hybrid = fixture({ total: 10, filtered: ["workModes"] });
    const kept = await hybrid.store.results(query({ q: "remote in", workMode: "hybrid" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitLocation).toBeUndefined();
    const placed = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    const located = await placed.store.results(query({ q: "remote in india", location: "India" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitLocation).toBeUndefined();
  });

  it("lets the typed place win over the connection's country default (locDefault=1)", async () => {
    const test = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "remote in india", location: "United States", locDefault: "1" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result.splitQuery).toBeUndefined();
  });

  it("keeps a query whose place is not a known place as today's D-772 title search", async () => {
    const test = fixture({ total: 2, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "remote in sales" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBe("in sales");
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.every(statement => !statement.sql.includes("j.locations in"))).toBe(true);
  });

  it("keeps remote data analyst (D-772) and remote jobs (D-777) unchanged", async () => {
    const analyst = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const data = await analyst.store.results(query({ q: "remote data analyst" }));
    expect(data.splitQuery).toBe("data analyst");
    expect(data.splitWorkMode).toBe("remote");
    expect(data.splitLocation).toBeUndefined();
    const jobs = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const bare = await jobs.store.results(query({ q: "remote jobs" }));
    expect(bare.splitWorkMode).toBe("remote");
    expect(bare.splitQuery).toBeUndefined();
    expect(bare.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-work-mode-phrases (D-811): hybrid and onsite phrases search the Hybrid and On-site work modes", () => {
  const modeFacets = (mode: "hybrid" | "onsite") => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: mode, count: 10 }];
    return facets;
  };

  it.each([
    ["hybrid jobs", "hybrid"],
    ["hybrid roles", "hybrid"],
    ["hybrid work", "hybrid"],
    ["onsite jobs", "onsite"],
    ["on-site jobs", "onsite"],
    ["on site jobs", "onsite"],
    ["work from office", "onsite"],
    ["work from office jobs", "onsite"],
    ["in office jobs", "onsite"],
    ["in-office jobs", "onsite"],
  ] as const)("q=%j searches the %s work mode with splitWorkMode and no splitQuery", async (q, mode) => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: modeFacets(mode) });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(10);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes(mode))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /hybrid (jobs|roles|work)|onsite (jobs|roles)|on-site|on site|work from office|in office|in-office/i.test(String(param))))).toBe(true);
  });

  it.each([
    ["hybrid engineer", "engineer", "hybrid"],
    ["hybrid data analyst", "data analyst", "hybrid"],
    ["onsite engineer", "engineer", "onsite"],
    ["onsite data analyst", "data analyst", "onsite"],
    ["on-site engineer", "engineer", "onsite"],
    ["work from office engineer", "engineer", "onsite"],
  ] as const)("q=%j searches %j with the %s work mode", async (q, words, mode) => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: modeFacets(mode) });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitQuery).toBe(words);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes(mode))).toBe(true);
    expect(statements.some(statement => statement.params.some(param => words.split(" ").every(word => String(param).toLowerCase().includes(word))))).toBe(true);
  });

  it("keeps an explicit work mode or place as typed, and lets the phrase win over the connection default", async () => {
    const remote = companySearchFixture({ filtered: ["workModes"], total: 10 });
    const kept = await remote.store.results(query({ q: "hybrid engineer", workMode: "remote" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitQuery).toBeUndefined();
    const placed = companySearchFixture({ vocabulary: [{ locations: '["London"]', workMode: "hybrid" }], total: 10 });
    const located = await placed.store.results(query({ q: "hybrid engineer", location: "London" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitQuery).toBeUndefined();
    const test = fixture({ total: 10, filtered: ["workModes"], facets: modeFacets("hybrid") });
    const result = await test.store.results(query({ q: "hybrid jobs", location: "India", locDefault: "1" }));
    expect(result.splitWorkMode).toBe("hybrid");
    expect(result.splitQuery).toBeUndefined();
  });

  it.each([
    ["hybrid jobs in india", "india", "hybrid", '["India"]'],
    ["hybrid jobs india", "india", "hybrid", '["India"]'],
    ["onsite jobs in bengaluru", "bengaluru", "onsite", '["Bengaluru"]'],
  ] as const)("q=%j applies the %s work mode and the Location filter %j with no title words", async (q, place, mode, stored) => {
    const test = fixture({ total: 10, vocabulary: [{ locations: stored, workMode: mode }], filtered: ["workModes"], facets: modeFacets(mode) });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(10);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes(mode))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
  });

  it("keeps a query whose place is not a known place as the title search in that work mode", async () => {
    const test = fixture({ total: 2, filtered: ["workModes"], facets: modeFacets("hybrid") });
    const result = await test.store.results(query({ q: "hybrid in sales" }));
    expect(result.splitWorkMode).toBe("hybrid");
    expect(result.splitQuery).toBe("in sales");
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.every(statement => !statement.sql.includes("j.locations in"))).toBe(true);
  });

  it("leaves single-word hybrid/onsite and remote phrases unchanged", async () => {
    expect((await fixture({ total: 10 }).store.results(query({ q: "hybrid" }))).splitWorkMode).toBeUndefined();
    expect((await fixture({ total: 10 }).store.results(query({ q: "onsite" }))).splitWorkMode).toBeUndefined();
    expect((await fixture({ total: 10, filtered: ["workModes"], facets: modeFacets("hybrid") }).store.results(query({ q: "remote jobs" }))).splitWorkMode).toBe("remote");
    expect((await fixture({ total: 10, filtered: ["workModes"], facets: modeFacets("hybrid") }).store.results(query({ q: "work from home" }))).splitWorkMode).toBe("remote");
  });
});

describe("SEARCH-tech-skill-queries (D-775): technical skill terms stay whole tokens in /api/jobs results", () => {
  const summaryFor = (q: string) => render(buildJobExplorerQueries(query({ q }), now).summary);
  const pageFor = (q: string, sort?: "newest" | "relevant") => render(buildJobExplorerQueries(query({ q, ...(sort ? { sort } : {}) }), now).page);
  const plansFor = (q: string) => buildJobExplorerQueries(query({ q }), now);
  const everyStatement = (q: string) => {
    const plan = plansFor(q);
    return [plan.summary, plan.locations, plan.companies, plan.industries, plan.facetUnion, plan.page].map(statement => render(statement));
  };

  it("C++ matches only C++/CPP/cplusplus titles, never the old single-letter scan", () => {
    const summary = summaryFor("C++");
    expect(summary.sql).not.toContain("MATCH(j.title)");
    expect(summary.sql).toContain("j.title LIKE ?");
    for (const other of ["j.snippet LIKE ?", "c.name LIKE ?", "j.locations LIKE ?", "LOWER(c.name) LIKE ?"]) {
      expect(summary.sql).not.toContain(other);
    }
    expect(summary.params).toEqual(expect.arrayContaining(["%c++%", "%cpp%", "%cplusplus%"]));
    expect(summary.params).not.toContain("%c%");
  });

  it("C# matches only C#/CSharp titles, never the old single-letter scan", () => {
    const summary = summaryFor("C#");
    expect(summary.sql).not.toContain("MATCH(j.title)");
    expect(summary.params).toEqual(expect.arrayContaining(["%c#%", "%csharp%"]));
    expect(summary.params).not.toContain("%c%");
  });

  it(".NET matches only .NET/DotNet/ASP.NET/ASPNet titles, never Network or net*", () => {
    const summary = summaryFor(".NET");
    expect(summary.sql).not.toContain("MATCH(j.title)");
    expect(summary.params).toEqual(expect.arrayContaining(["%.net%", "%dotnet%", "%asp.net%", "%aspnet%"]));
    expect(summary.params).not.toContain("%net%");
  });

  it.each([
    ["C++ developer", ["%c++%", "%cpp%", "%cplusplus%", "%developer%", "%engineer%", "%dev%"]],
    ["C# developer", ["%c#%", "%csharp%", "%developer%", "%engineer%", "%dev%"]],
    [".NET developer", ["%.net%", "%dotnet%", "%asp.net%", "%aspnet%", "%developer%", "%engineer%", "%dev%"]],
    ["Node.js developer", ["%node.js%", "%nodejs%", "%node js%", "%developer%", "%engineer%", "%dev%"]],
  ])("%s keeps every skill and role term AND-ed", (q, expected) => {
    const summary = summaryFor(q);
    expect(summary.sql).not.toContain("MATCH(j.title)");
    expect(summary.params).toEqual(expect.arrayContaining(expected));
    expect(summary.sql).toContain(" AND ");
    expect(summary.sql).not.toContain("j.snippet LIKE ?");
  });

  it("a skill query matches only its real spellings in every count, facet and page read", () => {
    for (const statement of everyStatement("C++")) {
      expect(statement.sql).not.toContain("MATCH(j.title)");
      expect(statement.sql).toContain("j.title LIKE ?");
      expect(statement.params).toContain("%c++%");
      expect(statement.params).not.toContain("%c%");
    }
    const newest = pageFor("C++", "newest");
    const relevant = pageFor("C++", "relevant");
    for (const page of [newest, relevant]) {
      expect(page.sql).not.toContain("MATCH(j.title)");
      expect(page.params).toContain("%c++%");
      expect(page.params).not.toContain("%c%");
    }
    // The relevant order ranks the exact skill title, its prefix and drivers first, never a broad LIKE '%c%'.
    expect(relevant.sql).toContain("(j.title LIKE ?) DESC");
    expect(relevant.sql).not.toContain("LOWER(c.name) LIKE ?");
  });

  it("nodejs and Node.js match the same reviewed spellings", () => {
    for (const q of ["Node.js", "nodejs", "Node JS"]) {
      const summary = summaryFor(q);
      expect(summary.params).toEqual(expect.arrayContaining(["%node.js%", "%nodejs%", "%node js%"]));
      expect(summary.params).not.toContain("%node%");
      expect(summary.sql).not.toContain("MATCH(j.title)");
    }
  });

  it("JOBS-short-role-word-substring (D-961): reads a plain one-letter query and existing short-term queries as whole-word title terms", () => {
    const single = summaryFor("c");
    expect(single.sql).not.toContain("MATCH(j.title)");
    expect(single.sql).toContain("REGEXP_LIKE");
    expect(single.sql).not.toContain("j.snippet LIKE ?");
    expect(single.sql).not.toContain("c.name LIKE ?");
    expect(single.sql).not.toContain("j.locations LIKE ?");
    expect(single.params).toContain(jobTitleTermPattern("c", "[:alnum:]"));
    expect(single.params).not.toContain("%c%");

    const short = summaryFor("sr frontend developer");
    expect(short.sql).not.toContain("MATCH(j.title)");
    expect(short.sql).not.toContain("j.snippet LIKE ?");
    expect(short.params).toEqual(expect.arrayContaining([
      jobTitleTermPattern("sr", "[:alnum:]"),
      jobTitleTermPattern("frontend", "[:alnum:]"),
      jobTitleTermPattern("engineer", "[:alnum:]"),
      jobTitleTermPattern("developer", "[:alnum:]"),
    ]));
  });
});

describe("JOBS-short-role-word-substring (D-961): short role words match whole words, not snippet substrings", () => {
  const patternOf = (text: string, whole = false) => jobTitleTermPattern(text, "[:alnum:]", whole) ?? "";
  const summaryFor = (q: string) => render(buildJobExplorerQueries(query({ q }), now).summary);
  const titlePatterns = (q: string) => summaryFor(q).params
    .filter((param): param is string => typeof param === "string" && param.startsWith("(?<![[:alnum:]])"))
    .map(param => new RegExp(param.replaceAll("[:alnum:]", "a-zA-Z0-9"), "i"));
  const matchesAny = (patterns: readonly RegExp[], value: string) => patterns.some(pattern => pattern.test(value));

  it.each([
    ["hr", ["Senior HR Business Partner", "People Operations Partner"], ["Threat Investigator Team Lead", "Three Sixty Lead", "Part Advisor"]],
    ["it", ["IT Helpdesk Specialist II", "Information Technology Specialist"], ["Digital Marketing Manager", "Part Advisor"]],
    ["ai", ["AI Support Engineer, Ads", "Artificial Intelligence Researcher"], ["Maintenance Technician", "Part Advisor"]],
    ["ui", ["UI/UX Designer | Banking", "Product Designer"], ["Building Maintenance Engineer", "Part Advisor"]],
    ["ux", ["UX Design Intern", "Product Designer"], ["Luxury Sales Associate", "Founding Talent Recruiter"]],
    ["qa", ["QA Automation Engineer, Oracle ERP", "Test Engineer"], ["Qatar Airways Analyst", "Part Advisor"]],
    ["ml", ["ML Engineer", "Machine Learning Engineer, Growth"], ["HTML Email Developer", "Part Advisor"]],
    ["pm", ["PM- Channels", "Product Manager"], ["Expansion & Market Development Manager", "Part Advisor"]],
    ["bi", ["BI Analyst"], ["Ability Support Coordinator", "Part Advisor"]],
    ["pr", ["PR Lead, EMEA"], ["Program Manager", "Part Advisor"]],
  ] as const)("q=%j matches the role titles %j as whole words and never %j", (q, roles, others) => {
    const summary = summaryFor(q);
    expect(summary.sql).not.toContain("MATCH(j.title)");
    expect(summary.sql).not.toContain("j.snippet LIKE ?");
    expect(summary.sql).not.toContain("j.locations LIKE ?");
    expect(summary.sql).toContain("REGEXP_LIKE");
    expect(summary.params).toContain(patternOf(q));
    const patterns = titlePatterns(q);
    for (const title of roles) expect(matchesAny(patterns, title), title).toBe(true);
    for (const title of others) expect(matchesAny(patterns, title), title).toBe(false);
  });

  it.each([
    ["hr jobs", "hr", ["hr", "people"]],
    ["it jobs", "it", ["it", "information technology"]],
    ["ai jobs", "ai", ["ai", "artificial intelligence"]],
    ["ui jobs", "ui", ["ui", "ux", "product designer"]],
    ["ux jobs", "ux", ["ux", "ui", "product designer"]],
    ["qa jobs", "qa", ["qa", "quality assurance", "test"]],
    ["ml jobs", "ml", ["ml", "machine learning"]],
    ["pm jobs", "pm", ["pm", "product manager"]],
    ["bi jobs", "bi", ["bi"]],
    ["pr jobs", "pr", ["pr"]],
  ] as const)("%j strips the job word to %j and searches the reviewed whole-word alternatives", async (typed, kept, alternatives) => {
    const test = fixture({ total: 10 });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: typed }));
    expect(result.splitQuery).toBe(kept);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const expected = render(buildJobExplorerQueries(query({ q: kept }), now).summary);
    const summary = statements.find(statement => statement.sql === expected.sql);
    expect(summary, typed).toBeDefined();
    expect(summary!.params).toEqual(expected.params);
    expect(summary!.sql).not.toContain("j.snippet LIKE ?");
    expect(summary!.sql).not.toContain("j.locations LIKE ?");
    for (const alternative of alternatives) expect(summary!.params, `${typed} ${alternative}`).toContain(patternOf(alternative));
  });

  it("keeps the full-text and short-word controls unchanged", () => {
    for (const q of ["quality assurance engineer", "human resources", "information technology", "product manager", "machine learning engineer"]) {
      expect(summaryFor(q).sql, q).toContain("MATCH(j.title) AGAINST (? IN BOOLEAN MODE)");
    }
    for (const [q, term] of [["ux designer", "ux"], ["qa engineer remote", "qa"], ["hr manager remote", "hr"]] as const) {
      const summary = summaryFor(q);
      expect(summary.sql, q).not.toContain("j.snippet LIKE ?");
      expect(summary.params, q).toContain(patternOf(term));
    }
  });
});

describe("D-770 inline place split", () => {
  it("splits a trailing place from q when no location is set and returns the split fields", async () => {
    const test = fixture({ total: 3, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "Engineer in Bengaluru" }));
    expect(result.total).toBe(3);
    expect(result.splitQuery).toBe("Engineer");
    expect(result.splitLocation).toBe("Bengaluru");
    const statements = test.execute.mock.calls.map(([statement]) => render(statement));
    expect(statements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
    expect(statements[1]?.sql).toContain("SELECT DISTINCT j.locations");
  });

  it("treats locDefault=1 as only the connection default so the inline place wins", async () => {
    const test = fixture({ total: 4, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "Engineer in Bengaluru", location: "India", locDefault: "1" }));
    expect(result.total).toBe(4);
    expect(result.splitQuery).toBe("Engineer");
    expect(result.splitLocation).toBe("Bengaluru");
  });

  it("keeps an explicit location the seeker chose over an inline place", async () => {
    const test = fixture({ total: 5, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    const result = await test.store.results(query({ q: "Engineer in Bengaluru", location: "India" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement));
    expect(statements[0]?.sql).toContain("SELECT DISTINCT j.locations");
    expect(statements[0]?.sql).not.toContain("LOWER(TRIM(c.name)) =");
  });

  it("keeps a company name ending in a place whole", async () => {
    const test = fixture({ total: 1 });
    test.execute.mockResolvedValueOnce([[{ id: 9 }], []]);
    const result = await test.store.results(query({ q: "Acme London" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement));
    expect(statements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
  });

  it("leaves a query with no trailing place unchanged", async () => {
    const test = fixture({ total: 2 });
    const result = await test.store.results(query({ q: "Engineer" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement));
    expect(statements[0]?.sql).not.toContain("LOWER(TRIM(c.name)) =");
  });

  it.each([
    ["engineer in uk", "engineer", "uk"],
    ["engineer in uae", "engineer", "uae"],
    ["engineer in korea", "engineer", "korea"],
    ["engineer in great britain", "engineer", "great britain"],
    ["engineer in czech republic", "engineer", "czech republic"],
    ["engineer in united states of america", "engineer", "united states of america"],
    ["engineer in united kingdom", "engineer", "united kingdom"],
  ] as const)("D-804: q=%j splits the everyday country name as the inline place", async (q, splitQuery, splitLocation) => {
    const test = fixture({ total: 10, vocabulary: [{ locations: `["${splitLocation}"]`, workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.splitQuery).toBe(splitQuery);
    expect(result.splitLocation).toBe(splitLocation);
  });

  it("D-804: leaves a country prefix with no full alias unsplit", async () => {
    const test = fixture({ total: 2 });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "engineer in czech" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-place-postal-qualifier (D-850): a comma-qualified place splits into the Location filter", () => {
  it.each([
    ["engineer in San Francisco, CA", "San Francisco, CA"],
    ["engineer in London, UK", "London, UK"],
    ["engineer in New York, NY", "New York, NY"],
    ["engineer in Austin, TX", "Austin, TX"],
    ["engineer in Toronto, ON", "Toronto, ON"],
    ["engineer in Sydney, NSW", "Sydney, NSW"],
  ] as const)("q=%j splits to query engineer and location %j", async (q, place) => {
    const test = fixture({ total: 10, vocabulary: [{ locations: JSON.stringify([place.split(",")[0]]), workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe(place);
  });

  it("keeps a comma-qualified tail that resolves to no place unsplit", async () => {
    const test = fixture({ total: 2 });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "engineer in San Francisco, ZZ" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-in-the-place-query (D-837): 'in the' is the connector before a trailing place", () => {
  it.each([
    ["engineer in the united states", "united states"],
    ["engineer in the uk", "uk"],
  ] as const)("q=%j answers the same catalog jobs as q=engineer&location=%j with splitQuery engineer", async (q, place) => {
    const splitTest = fixture({ total: 10, vocabulary: [{ locations: `["${place}"]`, workMode: "hybrid" }] });
    splitTest.execute.mockResolvedValueOnce([[], []]);
    const split = await splitTest.store.results(query({ q }));
    const explicitTest = fixture({ total: 10, vocabulary: [{ locations: `["${place}"]`, workMode: "hybrid" }] });
    const explicit = await explicitTest.store.results(query({ q: "engineer", location: place }));
    expect(split.splitQuery).toBe("engineer");
    expect(split.splitLocation).toBe(place);
    expect(split.total).toBe(10);
    expect(explicit.splitQuery).toBeUndefined();
    expect(explicit.splitLocation).toBeUndefined();
    expect(explicit.total).toBe(split.total);
    const splitStatements = splitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const explicitStatements = explicitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(splitStatements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
    expect(splitStatements.slice(1)).toEqual(explicitStatements);
  });

  it.each([
    ["engineer in the united states", "united states"],
    ["engineer in the uk", "uk"],
  ] as const)("lets the inline place win over the connection default for %j (locDefault=1)", async (q, place) => {
    const splitTest = fixture({ total: 10, vocabulary: [{ locations: `["${place}"]`, workMode: "hybrid" }] });
    splitTest.execute.mockResolvedValueOnce([[], []]);
    const split = await splitTest.store.results(query({ q, location: "India", locDefault: "1" }));
    const explicitTest = fixture({ total: 10, vocabulary: [{ locations: `["${place}"]`, workMode: "hybrid" }] });
    const explicit = await explicitTest.store.results(query({ q: "engineer", location: place }));
    expect(split.splitQuery).toBe("engineer");
    expect(split.splitLocation).toBe(place);
    expect(split.total).toBe(10);
    expect(explicit.splitQuery).toBeUndefined();
    expect(explicit.splitLocation).toBeUndefined();
    const splitStatements = splitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const explicitStatements = explicitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(splitStatements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
    expect(splitStatements.slice(1)).toEqual(explicitStatements);
  });

  it.each([
    ["jobs in the uk", "jobs in uk", "uk", '["UK"]'],
    ["jobs in the united states", "jobs in united states", "united states", '["United States"]'],
    ["careers in the uk", "careers in uk", "uk", '["UK"]'],
  ] as const)("q=%j answers the same place-only jobs as q=%j with splitLocation %j", async (q, explicitQ, place, stored) => {
    const options = () => ({ total: 10, vocabulary: [{ locations: stored, workMode: "hybrid" }] });
    const splitTest = fixture(options());
    splitTest.execute.mockResolvedValueOnce([[], []]);
    const split = await splitTest.store.results(query({ q }));
    const explicitTest = fixture(options());
    explicitTest.execute.mockResolvedValueOnce([[], []]);
    const explicit = await explicitTest.store.results(query({ q: explicitQ }));
    expect(split.splitPlaceOnly).toBe(true);
    expect(split.splitLocation).toBe(place);
    expect(split.splitQuery).toBeUndefined();
    expect(split.total).toBe(10);
    expect(explicit.splitPlaceOnly).toBe(true);
    expect(explicit.splitLocation).toBe(place);
    expect(explicit.splitQuery).toBeUndefined();
    expect(explicit.total).toBe(split.total);
    const splitStatements = splitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const explicitStatements = explicitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(splitStatements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
    expect(explicitStatements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
    expect(splitStatements.slice(1)).toEqual(explicitStatements.slice(1));
  });

  it("D-837: keeps the gazetteer's own 'the' name for a place-only jobs query", async () => {
    const test = fixture({ total: 38, vocabulary: [{ locations: '["The Netherlands"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "jobs in the netherlands" }));
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitLocation).toBe("the netherlands");
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(38);
  });
});

describe("SEARCH-role-jobs-query (D-783): job-search words beside a role", () => {
  const listedCompanies = (names: Array<{ slug: string; name: string }>) => [names, []];
  const listed = [{ slug: "acme", name: "Acme" }, { slug: "stripe", name: "Stripe" }];

  it("strips the job word and answers exactly what the role words alone answer", async () => {
    const test = fixture({ total: 10 });
    test.execute.mockResolvedValueOnce(listedCompanies(listed));
    const result = await test.store.results(query({ q: "engineer jobs" }));
    expect(result.total).toBe(10);
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitWorkMode).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("FROM companies c WHERE c.status = 'listed'");
    const expected = render(buildJobExplorerQueries(query({ q: "engineer" }), now).summary);
    expect(statements[1]?.sql).toBe(expected.sql);
    expect(statements[1]?.params).toEqual(expected.params);
    expect(statements.slice(1).every(statement => !statement.params.some(param => /jobs/i.test(String(param))))).toBe(true);
  });

  it.each(["engineer roles", "engineer job", "engineer positions", "engineer vacancies", "data analyst jobs", "nurse jobs", "jobs for software engineer"])(
    "strips the job word from %j", async q => {
      const test = fixture({ total: 3 });
      test.execute.mockResolvedValueOnce(listedCompanies(listed));
      const result = await test.store.results(query({ q }));
      expect(result.splitQuery).toBeDefined();
      expect(result.splitWorkMode).toBeUndefined();
      const expected = render(buildJobExplorerQueries(query({ q: result.splitQuery! }), now).summary);
      const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
      expect(statements[1]?.sql).toBe(expected.sql);
      expect(statements[1]?.params).toEqual(expected.params);
    },
  );

  it("skips the strip when exact=1 asks for the typed words", async () => {
    const test = fixture({ total: 1 });
    const result = await test.store.results(query({ q: "engineer jobs", exact: "1" }));
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("COUNT(*) AS total");
    expect(statements.some(statement => statement.params.some(param => /jobs/i.test(String(param))))).toBe(true);
  });

  it("keeps an explicit location and applies it to the kept words", async () => {
    const test = fixture({ total: 7, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce(listedCompanies(listed));
    const result = await test.store.results(query({ q: "engineer jobs", location: "India" }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.total).toBe(7);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.slice(1).every(statement => !statement.params.some(param => /jobs/i.test(String(param))))).toBe(true);
    expect(statements.some(statement => statement.params.some(param => String(param).includes("engineer")))).toBe(true);
  });

  it("keeps the filters and sort on the kept words", async () => {
    const test = fixture({ total: 5, filtered: ["workModes"] });
    test.execute.mockResolvedValueOnce(listedCompanies(listed));
    const result = await test.store.results(query({ q: "data analyst roles", workMode: "remote", sort: "relevant" }));
    expect(result.splitQuery).toBe("data analyst");
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.params.some(param => /analyst/i.test(String(param))))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /roles/i.test(String(param))))).toBe(true);
  });

  it("keeps the kept words' company-first check: a listed company name is never stripped", async () => {
    const test = companySearchFixture({ checks: [[], ["Stripe"]], total: 1 });
    test.execute.mockResolvedValueOnce(listedCompanies(listed));
    const result = await test.store.results(query({ q: "stripe careers" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitWorkMode).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("FROM companies c WHERE c.status = 'listed' ORDER BY");
    const summary = render(test.execute.mock.calls[3]![0] as SQL);
    expect(summary.params.some(param => /stripe/i.test(String(param)))).toBe(true);
    expect(summary.params.some(param => /careers/i.test(String(param)))).toBe(false);
  });

  it("composes the strip with the inline place split (D-770)", async () => {
    const test = fixture({ total: 4, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    test.execute.mockResolvedValueOnce(listedCompanies(listed));
    const result = await test.store.results(query({ q: "Engineer jobs in Bengaluru" }));
    expect(result.splitQuery).toBe("Engineer");
    expect(result.splitLocation).toBe("Bengaluru");
    expect(result.total).toBe(4);
  });

  it("keeps Remote roles and remote jobs as the D-777 Remote work mode (no job-word split)", async () => {
    for (const q of ["Remote roles", "remote jobs"]) {
      const test = fixture({ total: 1, filtered: ["workModes"] });
      const result = await test.store.results(query({ q }));
      expect(result.splitQuery, q).toBeUndefined();
      expect(result.splitWorkMode, q).toBe("remote");
      const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
      expect(statements[0]?.sql, q).toContain("COUNT(*) AS total");
    }
  });
});

describe("SEARCH-bare-jobs-query (D-955): a bare job-search phrase is the unfiltered jobs list", () => {
  const statementsOf = (test: ReturnType<typeof fixture>, skip = 0) =>
    test.execute.mock.calls.slice(skip).map(([statement]) => render(statement as SQL));

  it.each(["jobs", "vacancies", "openings", "positions", "roles", "hiring", "job openings", "open positions", "job vacancies"])("answers %j as the unfiltered list with splitBareJobQuery", async q => {
    const test = fixture({ total: 38443 });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(38443);
    expect(result.splitBareJobQuery).toBe(true);
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitWorkMode).toBeUndefined();
    const statements = statementsOf(test);
    expect(statements[0]?.sql).toContain("FROM companies c WHERE c.status = 'listed'");
    const plain = fixture({ total: 38443 });
    await plain.store.results(query({}));
    expect(statementsOf(test, 1).map(statement => statement.sql)).toEqual(statementsOf(plain).map(statement => statement.sql));
    expect(statementsOf(test, 1).map(statement => statement.params)).toEqual(statementsOf(plain).map(statement => statement.params));
  });

  it.each([
    ["jobs", { location: "India" }, { total: 2984, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] }],
    ["jobs", { workMode: "remote" }, { total: 4706, filtered: ["workModes"] }],
    ["vacancies", { location: "India", workMode: "remote", sort: "newest" }, { total: 1200, vocabulary: [{ locations: '["India"]', workMode: "remote" }], filtered: ["workModes"] }],
  ] as const)("keeps the chosen filters on %j with %j", async (q, filters, options) => {
    const test = fixture(options);
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q, ...filters }));
    expect(result.splitBareJobQuery).toBe(true);
    expect(result.total).toBe(options.total);
    const plain = fixture(options);
    await plain.store.results(query(filters));
    expect(statementsOf(test, 1).map(statement => statement.sql)).toEqual(statementsOf(plain).map(statement => statement.sql));
    expect(statementsOf(test, 1).map(statement => statement.params)).toEqual(statementsOf(plain).map(statement => statement.params));
  });

  it("keeps a listed company whose own name is the query whole", async () => {
    const test = fixture({ total: 1 });
    test.execute.mockResolvedValueOnce([[{ id: 7 }], []]);
    const result = await test.store.results(query({ q: "Jobs" }));
    expect(result.splitBareJobQuery).toBeUndefined();
    const statements = statementsOf(test);
    expect(statements[0]?.sql).toContain("FROM companies c WHERE c.status = 'listed'");
    expect(statements[1]?.params.some(param => /jobs/i.test(String(param)))).toBe(true);
  });

  it("keeps exact=1 searching the typed words", async () => {
    const test = fixture({ total: 0 });
    const result = await test.store.results(query({ q: "jobs", exact: "1" }));
    expect(result.splitBareJobQuery).toBeUndefined();
    const statements = statementsOf(test);
    expect(statements[0]?.sql).toContain("COUNT(*) AS total");
    expect(statements.some(statement => statement.params.some(param => /jobs/i.test(String(param))))).toBe(true);
  });
});

describe("SEARCH-jobs-word-place-query (D-845): the job word stripped before the place or remote split", () => {
  const listedCompanies = (names: Array<{ slug: string; name: string }>) => [names, []];
  const listed = [{ slug: "acme", name: "Acme" }, { slug: "stripe", name: "Stripe" }];
  const placeVocabulary = [{ locations: '["India","London","Remote"]', workMode: "hybrid" }];

  it.each([
    ["software engineer remote jobs", "software engineer", "remote"],
    ["engineer in india jobs", "engineer", "india"],
    ["software engineer london jobs", "software engineer", "london"],
    ["data analyst remote jobs", "data analyst", "remote"],
    ["nurse remote jobs", "nurse", "remote"],
    ["engineer remote jobs", "engineer", "remote"],
  ] as const)("%j answers %j in %j, with the Location filter and no job word in the SQL", async (q, expectedQuery, expectedLocation) => {
    const test = fixture({ total: 42, vocabulary: placeVocabulary });
    test.execute.mockResolvedValueOnce(listedCompanies(listed));
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(42);
    expect(result.splitQuery).toBe(expectedQuery);
    expect(result.splitLocation).toBe(expectedLocation);
    expect(result.splitWorkMode).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("FROM companies c WHERE c.status = 'listed' ORDER BY");
    const summary = statements[2]!;
    expect(summary.sql).toContain("MATCH(j.title) AGAINST (? IN BOOLEAN MODE)");
    expect(summary.sql).toContain("j.locations in (?)");
    expect(summary.params.some(param => String(param).toLowerCase().includes(expectedQuery.split(" ")[0]!))).toBe(true);
    expect(summary.params.some(param => /^jobs?$/i.test(String(param)))).toBe(false);
    expect(statements.slice(1).every(statement => !statement.params.some(param => /^jobs?$/i.test(String(param))))).toBe(true);
  });

  it.each([
    ["jobs remote software engineer", "software engineer"],
    ["jobs remote data analyst", "data analyst"],
  ] as const)("%j strips the leading job word and re-reads the remote phrase", async (q, expectedQuery) => {
    const test = fixture({ total: 470, filtered: ["workModes"] });
    test.execute.mockResolvedValueOnce(listedCompanies(listed));
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(470);
    expect(result.splitQuery).toBe(expectedQuery);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("FROM companies c WHERE c.status = 'listed' ORDER BY");
    const expected = render(buildJobExplorerQueries(query({ q: expectedQuery, workMode: "remote" }), now).summary);
    expect(statements[1]?.sql).toBe(expected.sql);
    expect(statements[1]?.params).toEqual(expected.params);
    expect(statements.slice(1).every(statement => !statement.params.some(param => /^jobs?$/i.test(String(param))))).toBe(true);
  });

  it("keeps an explicit work mode and an explicit location, and lets a locDefault=1 country default be split (D-514)", async () => {
    const hybrid = fixture({ total: 5, filtered: ["workModes"] });
    hybrid.execute.mockResolvedValueOnce(listedCompanies(listed));
    const explicitWorkMode = await hybrid.store.results(query({ q: "jobs remote software engineer", workMode: "hybrid" }));
    expect(explicitWorkMode.splitQuery).toBe("remote software engineer");
    expect(explicitWorkMode.splitWorkMode).toBeUndefined();

    const located = fixture({ total: 5, vocabulary: placeVocabulary });
    located.execute.mockResolvedValueOnce(listedCompanies(listed));
    const explicitLocation = await located.store.results(query({ q: "jobs remote software engineer", location: "India" }));
    expect(explicitLocation.splitQuery).toBe("remote software engineer");
    expect(explicitLocation.splitWorkMode).toBeUndefined();
    expect(explicitLocation.splitLocation).toBeUndefined();

    const defaulted = fixture({ total: 475, filtered: ["workModes"] });
    defaulted.execute.mockResolvedValueOnce(listedCompanies(listed));
    const defaultLocation = await defaulted.store.results(query({ q: "jobs remote software engineer", location: "India", locDefault: "1" }));
    expect(defaultLocation.splitQuery).toBe("software engineer");
    expect(defaultLocation.splitWorkMode).toBe("remote");
    expect(defaultLocation.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-jobs-in-place-query (D-795): a place-only job query reads that place's jobs", () => {
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };

  it.each([
    ["jobs in bengaluru", "bengaluru"],
    ["jobs bengaluru", "bengaluru"],
    ["bengaluru jobs", "bengaluru"],
    ["Bengaluru openings", "Bengaluru"],
    ["openings in bengaluru", "bengaluru"],
  ] as const)("%j answers the place's jobs with splitPlaceOnly and splitLocation %j", async (q, place) => {
    const test = fixture({ total: 908, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(908);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitWorkMode).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const summary = statements[2]!;
    expect(summary.sql).toContain("COUNT(*) AS total");
    expect(summary.params.some(param => /bengaluru/i.test(String(param)))).toBe(true);
    expect(statements.slice(1).every(statement => !statement.params.some(param => /jobs|openings/i.test(String(param))))).toBe(true);
  });

  it("q=jobs in india answers India with no title words", async () => {
    const test = fixture({ total: 2984, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "jobs in india" }));
    expect(result.total).toBe(2984);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitLocation).toBe("india");
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.slice(1).every(statement => !statement.params.some(param => /jobs/i.test(String(param))))).toBe(true);
  });

  it.each(["jobs in remote", "roles in remote"])("%j reads the Remote work mode with splitWorkMode and splitPlaceOnly", async q => {
    const test = fixture({ total: 4713, filtered: ["workModes"], facets: remoteFacets() });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(4713);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.slice(1).every(statement => !statement.params.some(param => /jobs|roles/i.test(String(param))))).toBe(true);
  });

  it("answers jobs alone as the unfiltered list and keeps engineer in bengaluru and stripe careers unchanged", async () => {
    const alone = fixture({ total: 3 });
    alone.execute.mockResolvedValueOnce([[], []]);
    const jobs = await alone.store.results(query({ q: "jobs" }));
    expect(jobs.splitBareJobQuery).toBe(true);
    expect(jobs.splitPlaceOnly).toBeUndefined();
    expect(jobs.splitLocation).toBeUndefined();
    expect(jobs.splitQuery).toBeUndefined();

    const role = fixture({ total: 333, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    role.execute.mockResolvedValueOnce([[], []]);
    const engineer = await role.store.results(query({ q: "engineer in bengaluru" }));
    expect(engineer.splitPlaceOnly).toBeUndefined();
    expect(engineer.splitQuery).toBe("engineer");
    expect(engineer.splitLocation).toBe("bengaluru");

    const company = companySearchFixture({ checks: [[], ["Stripe"]], total: 1 });
    company.execute.mockResolvedValueOnce([[{ slug: "stripe", name: "Stripe" }], []]);
    const stripe = await company.store.results(query({ q: "stripe careers" }));
    expect(stripe.splitPlaceOnly).toBeUndefined();
    expect(stripe.splitQuery).toBeUndefined();
  });

  it("keeps the legacy inline place split when exact=1 asks for the typed words", async () => {
    const test = fixture({ total: 1, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "jobs in bengaluru", exact: "1" }));
    expect(result.splitPlaceOnly).toBeUndefined();
    expect(result.splitLocation).toBe("bengaluru");
    expect(result.splitQuery).toBe("jobs");
  });
});

describe("SEARCH-role-jobs-company-substring (D-852): a role word that is part of a company name still strips the job word", () => {
  const listedCompanies = (names: Array<{ slug: string; name: string }>) => [names, []];
  const listed = [
    { slug: "acme", name: "Acme" }, { slug: "stripe", name: "Stripe" },
    { slug: "databricks", name: "Databricks" }, { slug: "cloudflare", name: "Cloudflare" },
    { slug: "salesloft", name: "Salesloft" }, { slug: "asm-international", name: "ASM International" },
    { slug: "anthropic", name: "Anthropic" }, { slug: "time-doctor", name: "Time Doctor" },
    { slug: "airbnb", name: "Airbnb" }, { slug: "sofi", name: "SoFi" }, { slug: "legalist", name: "Legalist" },
    { slug: "jobandtalent", name: "Jobandtalent" }, { slug: "influxdata", name: "InfluxData" }, { slug: "uipath", name: "UiPath" },
  ];

  it.each([
    ["data jobs", "data"], ["ai jobs", "ai"], ["cloud jobs", "cloud"], ["finance jobs", "finance"],
    ["legal jobs", "legal"], ["talent jobs", "talent"], ["ux jobs", "ux"], ["ui jobs", "ui"],
    ["intern jobs", "intern"], ["sales jobs", "sales"], ["hr jobs", "hr"], ["doctor jobs", "doctor"],
  ] as const)("%j strips the job word and searches %j", async (q, kept) => {
    const test = fixture({ total: 10 });
    test.execute.mockResolvedValueOnce(listedCompanies(listed));
    const result = await test.store.results(query({ q }));
    expect(result.splitQuery).toBe(kept);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const expected = render(buildJobExplorerQueries(query({ q: kept }), now).summary);
    expect(statements[1]?.sql).toBe(expected.sql);
    expect(statements[1]?.params).toEqual(expected.params);
    expect(statements.slice(1).every(statement => !statement.params.some(param => /jobs/i.test(String(param))))).toBe(true);
  });

  it.each([
    ["stripe careers", "Stripe", "stripe"],
    ["google jobs", "Google", "google"],
    ["jobs at stripe", "Stripe", "stripe"],
  ] as const)("keeps %j as the company (D-771)", async (typed, companyName, company) => {
    const test = companySearchFixture({ checks: [[], [companyName]] });
    test.execute.mockResolvedValueOnce([[{ slug: company, name: companyName }], []]);
    const result = await test.store.results(query({ q: typed }));
    expect(result.splitQuery).toBeUndefined();
    const summary = render(test.execute.mock.calls[3]![0] as SQL);
    expect(summary.params).toContain(`${company}%`);
    expect(summary.params.some(value => typeof value === "string" && value.toLowerCase().includes(typed.toLowerCase()))).toBe(false);
  });
});

describe("SEARCH-employment-type-query (D-789): employment-type words are never a trailing place", () => {
  it.each(["engineer part", "engineer day", "software engineer full time", "engineer part time"])(
    "D-789: q=%j searches the typed words with no split and no company lookup", async q => {
      const test = fixture({ total: 209 });
      const result = await test.store.results(query({ q }));
      expect(result.total).toBe(209);
      expect(result.splitQuery).toBeUndefined();
      expect(result.splitLocation).toBeUndefined();
      const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
      expect(statements[0]?.sql).toContain("COUNT(*) AS total");
      expect(statements.some(statement => statement.sql.includes("LOWER(TRIM(c.name)) ="))).toBe(false);
    });

  it("D-789: part time answers the same total as its hyphenated form", async () => {
    const spaced = fixture({ total: 232, filtered: ["employmentTypes"] });
    const hyphen = fixture({ total: 232, filtered: ["employmentTypes"] });
    const spacedResult = await spaced.store.results(query({ q: "part time" }));
    const hyphenResult = await hyphen.store.results(query({ q: "part-time" }));
    expect(spacedResult.total).toBe(hyphenResult.total);
    expect(spacedResult.splitEmploymentType).toBe("part_time");
    expect(hyphenResult.splitEmploymentType).toBe("part_time");
    expect(spacedResult.splitQuery).toBeUndefined();
    expect(spacedResult.splitLocation).toBeUndefined();
  });

  it("D-789: part time in india still splits the place India", async () => {
    const test = fixture({ total: 10, filtered: ["employmentTypes"], vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "part time in india" }));
    expect(result.splitEmploymentType).toBe("part_time");
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBe("india");
  });

  it("D-789: part time remote still splits Remote", async () => {
    const test = fixture({ total: 10, filtered: ["employmentTypes"], vocabulary: [{ locations: '["Remote"]', workMode: "remote" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "part time remote" }));
    expect(result.splitEmploymentType).toBe("part_time");
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBe("remote");
  });
});

describe("SEARCH-common-word-place-split (D-829): common job-search words are never a trailing place", () => {
  it.each([
    "social media", "data center", "dev ops", "fine art", "paid media", "digital media",
    "contact center", "ml ops", "people ops", "revenue ops", "marketing ops", "business ops",
    "it ops", "corporate law", "react mobile", "apple ios",
  ])("D-829: q=%j searches the typed words with no split and no company lookup", async q => {
    const test = fixture({ total: 38 });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(38);
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("COUNT(*) AS total");
    expect(statements.some(statement => statement.sql.includes("LOWER(TRIM(c.name)) ="))).toBe(false);
  });

  it("D-829: q=social media answers the same catalog jobs as the same query with an explicit location", async () => {
    const rows = [row(91)];
    const plain = fixture({ total: 38, rows });
    const located = fixture({ total: 38, rows, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    const plainResult = await plain.store.results(query({ q: "social media" }));
    const locatedResult = await located.store.results(query({ q: "social media", location: "India" }));
    expect(plainResult.jobs.map(job => job.id)).toEqual(locatedResult.jobs.map(job => job.id));
    expect(plainResult.splitQuery).toBeUndefined();
    expect(plainResult.splitLocation).toBeUndefined();
    expect(locatedResult.splitQuery).toBeUndefined();
    expect(locatedResult.splitLocation).toBeUndefined();
  });

  it("D-829: q=social media in india still splits the place India", async () => {
    const test = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "social media in india" }));
    expect(result.splitQuery).toBe("social media");
    expect(result.splitLocation).toBe("india");
  });
});

describe("SEARCH-abbreviation-place-alias (D-876): two-letter job-title abbreviations are never a leading or trailing place", () => {
  const abbreviationPlaceResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
      { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
      { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
    ],
    places: [
      { kind: "country", id: 1, name: "Qatar", asciiName: "Qatar", aliases: ["Qatar", "QA", "QAT"], countryCode: "QA", population: 2_900_000 },
      { kind: "country", id: 2, name: "Anguilla", asciiName: "Anguilla", aliases: ["Anguilla", "AI", "AIA"], countryCode: "AI", population: 15_000 },
      { kind: "country", id: 3, name: "Croatia", asciiName: "Croatia", aliases: ["Croatia", "HR", "HRV"], countryCode: "HR", population: 3_800_000 },
      { kind: "country", id: 4, name: "Burundi", asciiName: "Burundi", aliases: ["Burundi", "BI", "BDI"], countryCode: "BI", population: 12_000_000 },
      { kind: "country", id: 5, name: "Puerto Rico", asciiName: "Puerto Rico", aliases: ["Puerto Rico", "PR", "PRI"], countryCode: "PR", population: 3_200_000 },
      { kind: "country", id: 6, name: "Saint Pierre and Miquelon", asciiName: "Saint Pierre and Miquelon", aliases: ["Saint Pierre and Miquelon", "PM", "SPM"], countryCode: "PM", population: 6_000 },
      { kind: "country", id: 7, name: "United Kingdom", asciiName: "United Kingdom", aliases: ["United Kingdom", "UK", "GB"], countryCode: "GB", population: 67_000_000 },
      { kind: "country", id: 8, name: "India", asciiName: "India", aliases: ["India", "IN"], countryCode: "IN", population: 1_400_000_000 },
      { kind: "country", id: 9, name: "Argentina", asciiName: "Argentina", aliases: ["Argentina", "AR"], countryCode: "AR", population: 46_000_000 },
      { kind: "country", id: 12, name: "Suriname", asciiName: "Suriname", aliases: ["Suriname", "SR", "SUR"], countryCode: "SR", population: 600_000 },
      { kind: "country", id: 13, name: "Bosnia and Herzegovina", asciiName: "Bosnia and Herzegovina", aliases: ["Bosnia and Herzegovina", "BA", "BIH"], countryCode: "BA", population: 3_200_000 },
      { kind: "region", id: 10, name: "Santiago del Estero", asciiName: "Santiago del Estero", aliases: [], countryCode: "AR", regionCode: "AR.22", population: 0 },
      { kind: "region", id: 11, name: "England", asciiName: "England", aliases: [], countryCode: "GB", regionCode: "GB.ENG", population: 0 },
      { kind: "city", id: 100, name: "Santiago del Estero", asciiName: "Santiago del Estero", aliases: ["SDE"], countryCode: "AR", regionCode: "AR.22", population: 400_000, latitude: -27.78, longitude: -64.26, featureCode: "PPL" },
      { kind: "city", id: 101, name: "London", asciiName: "London", aliases: [], countryCode: "GB", regionCode: "GB.ENG", population: 8_900_000, latitude: 51.5, longitude: -0.12, featureCode: "PPL" },
    ],
  })));

  it.each([
    "qa engineer", "ai engineer", "hr manager", "bi analyst", "pr manager", "pm analyst", "sde engineer",
    "qa analyst", "qa lead", "qa manager", "qa intern", "qa automation engineer",
    "hr executive", "hr recruiter", "bi developer", "ai researcher",
    "sr software engineer", "sr engineer", "sr developer", "sr product manager", "sr data analyst",
    "sr manager", "sr recruiter", "sr qa engineer", "ba analyst", "ba manager", "ba lead", "ba business analyst",
  ])("D-876: q=%j searches the typed words with no split and no company lookup", async q => {
    const test = fixture({ total: 261, places: abbreviationPlaceResolver });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(261);
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("COUNT(*) AS total");
    expect(statements.some(statement => statement.sql.includes("LOWER(TRIM(c.name)) ="))).toBe(false);
  });

  it("D-876: q=qa engineer answers the same catalog jobs as the same query with an explicit location", async () => {
    const rows = [row(91)];
    const plain = fixture({ total: 261, rows, places: abbreviationPlaceResolver });
    const located = fixture({ total: 261, rows, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], places: abbreviationPlaceResolver });
    const plainResult = await plain.store.results(query({ q: "qa engineer" }));
    const locatedResult = await located.store.results(query({ q: "qa engineer", location: "India" }));
    expect(plainResult.jobs.map(job => job.id)).toEqual(locatedResult.jobs.map(job => job.id));
    expect(plainResult.splitQuery).toBeUndefined();
    expect(plainResult.splitLocation).toBeUndefined();
    expect(locatedResult.splitQuery).toBeUndefined();
    expect(locatedResult.splitLocation).toBeUndefined();
  });

  it("D-876: q=qa engineer in london still splits the place London", async () => {
    const test = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], places: abbreviationPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "qa engineer in london" }));
    expect(result.splitQuery).toBe("qa engineer");
    expect(result.splitLocation).toBe("london");
  });

  it("D-876: q=uk engineer still splits the place UK", async () => {
    const test = fixture({ total: 470, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], places: abbreviationPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "uk engineer" }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("uk");
  });

  it("D-906: q=sr software engineer and q=ba analyst keep an explicit location with no split", async () => {
    for (const [q, location] of [["sr software engineer", "India"], ["ba analyst", "India"]] as const) {
      const plain = fixture({ total: 261, rows: [row(91)], places: abbreviationPlaceResolver });
      const located = fixture({ total: 261, rows: [row(91)], vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], places: abbreviationPlaceResolver });
      const plainResult = await plain.store.results(query({ q }));
      const locatedResult = await located.store.results(query({ q, location }));
      expect(plainResult.splitQuery, q).toBeUndefined();
      expect(plainResult.splitLocation, q).toBeUndefined();
      expect(locatedResult.splitQuery, q).toBeUndefined();
      expect(locatedResult.splitLocation, q).toBeUndefined();
      expect(plainResult.jobs.map(job => job.id), q).toEqual(locatedResult.jobs.map(job => job.id));
    }
  });

  it("D-906: q=sr engineer in london still splits the place London", async () => {
    const test = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], places: abbreviationPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "sr engineer in london" }));
    expect(result.splitQuery).toBe("sr engineer");
    expect(result.splitLocation).toBe("london");
  });

  it("D-906: q=engineer in suriname still splits the place Suriname", async () => {
    const test = fixture({ total: 470, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], places: abbreviationPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "engineer in suriname" }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("suriname");
  });
});

describe("SEARCH-tech-word-place-alias (D-931): tech-skill and role words are never a leading or trailing place", () => {
  const techWordPlaceResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
      { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
      { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
    ],
    places: [
      { kind: "country", id: 201, name: "United States", asciiName: "United States", aliases: ["United States", "US", "USA"], countryCode: "US", population: 330000000 },
      { kind: "country", id: 202, name: "Côte d'Ivoire", asciiName: "Cote d'Ivoire", aliases: ["Côte d'Ivoire", "CI", "CIV"], countryCode: "CI", population: 27000000 },
      { kind: "country", id: 203, name: "Philippines", asciiName: "Philippines", aliases: ["Philippines", "PH", "PHL"], countryCode: "PH", population: 110000000 },
      { kind: "country", id: 204, name: "Bolivia", asciiName: "Bolivia", aliases: ["Bolivia", "BO", "BOL"], countryCode: "BO", population: 12000000 },
      { kind: "country", id: 205, name: "Saudi Arabia", asciiName: "Saudi Arabia", aliases: ["Saudi Arabia", "SA", "SAU"], countryCode: "SA", population: 35000000 },
      { kind: "country", id: 206, name: "Kenya", asciiName: "Kenya", aliases: ["Kenya", "KE", "KEN"], countryCode: "KE", population: 54000000 },
      { kind: "country", id: 207, name: "Honduras", asciiName: "Honduras", aliases: ["Honduras", "HN", "HND"], countryCode: "HN", population: 10000000 },
      { kind: "city", id: 100, name: "El Cerrito", asciiName: "El Cerrito", aliases: ["Rust"], countryCode: "US", regionCode: null, population: 23549, latitude: 37.92, longitude: -122.31, featureCode: "PPL" },
      { kind: "city", id: 101, name: "Spring", asciiName: "Spring", aliases: [], countryCode: "US", regionCode: null, population: 54298, latitude: 30.08, longitude: -95.42, featureCode: "PPL" },
      { kind: "city", id: 102, name: "Séguéla", asciiName: "Seguela", aliases: ["SEO"], countryCode: "CI", regionCode: null, population: 60000, latitude: 7.96, longitude: -6.67, featureCode: "PPLA" },
      { kind: "city", id: 103, name: "Catarman", asciiName: "Catarman", aliases: ["CRM"], countryCode: "PH", regionCode: null, population: 50000, latitude: 12.5, longitude: 124.63, featureCode: "PPLA" },
      { kind: "city", id: 104, name: "Sucre", asciiName: "Sucre", aliases: ["SRE"], countryCode: "BO", regionCode: null, population: 300000, latitude: -19.04, longitude: -65.26, featureCode: "PPLA" },
      { kind: "city", id: 105, name: "Duba", asciiName: "Duba", aliases: ["DBA"], countryCode: "SA", regionCode: null, population: 22000, latitude: 27.35, longitude: 35.7, featureCode: "PPL" },
      { kind: "city", id: 106, name: "Mombasa", asciiName: "Mombasa", aliases: ["MBA"], countryCode: "KE", regionCode: null, population: 1200000, latitude: -4.05, longitude: 39.66, featureCode: "PPLA" },
      { kind: "city", id: 107, name: "San Carlos", asciiName: "San Carlos", aliases: ["SQL"], countryCode: "US", regionCode: null, population: 29931, latitude: 37.51, longitude: -122.26, featureCode: "PPL" },
      { kind: "country", id: 108, name: "United Kingdom", asciiName: "United Kingdom", aliases: ["United Kingdom", "UK", "GB"], countryCode: "GB", population: 67000000 },
      { kind: "country", id: 109, name: "India", asciiName: "India", aliases: ["India", "IN"], countryCode: "IN", population: 1400000000 },
      { kind: "city", id: 110, name: "London", asciiName: "London", aliases: [], countryCode: "GB", regionCode: null, population: 8900000, latitude: 51.5, longitude: -0.12, featureCode: "PPL" },
    ],
  })));

  it.each([
    "rust developer", "rust engineer", "rust software engineer", "spring boot developer", "spring developer",
    "seo manager", "seo analyst", "crm developer", "sre engineer", "sql dba", "sql developer", "mba intern",
  ])("D-931: q=%j searches the typed words with no split and no company lookup", async q => {
    const test = fixture({ total: 261, places: techWordPlaceResolver });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(261);
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("COUNT(*) AS total");
    expect(statements.some(statement => statement.sql.includes("LOWER(TRIM(c.name)) ="))).toBe(false);
  });

  it("D-931: q=rust developer answers the same catalog jobs as the same query with an explicit location", async () => {
    const rows = [row(91)];
    const plain = fixture({ total: 261, rows, places: techWordPlaceResolver });
    const located = fixture({ total: 261, rows, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], places: techWordPlaceResolver });
    const plainResult = await plain.store.results(query({ q: "rust developer" }));
    const locatedResult = await located.store.results(query({ q: "rust developer", location: "India" }));
    expect(plainResult.jobs.map(job => job.id)).toEqual(locatedResult.jobs.map(job => job.id));
    expect(plainResult.splitQuery).toBeUndefined();
    expect(plainResult.splitLocation).toBeUndefined();
    expect(locatedResult.splitQuery).toBeUndefined();
    expect(locatedResult.splitLocation).toBeUndefined();
  });

  it("D-931: q=rust developer in london still splits the place London", async () => {
    const test = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], places: techWordPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "rust developer in london" }));
    expect(result.splitQuery).toBe("rust developer");
    expect(result.splitLocation).toBe("london");
  });

  it("D-931: q=uk engineer still splits the place UK", async () => {
    const test = fixture({ total: 470, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], places: techWordPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "uk engineer" }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("uk");
  });
});

describe("SEARCH-new-grad-query (D-810): career-stage words are never a trailing place", () => {
  const newGradRow = { ...row(), title: "New Grad Software Engineer", locations: '["India"]' };
  const engineerRow = { ...row(), title: "Engineer", locations: '["India"]' };

  /** Shape-aware replies so the same fixture is valid before and after the D-810 guard removes the extra reads. */
  function careerStageStore(options: { total: number; rows?: object[]; vocabulary?: object[] } = { total: 1 }) {
    const replies: object[] = [
      ...aggregateReplies(options.total),
      [options.rows ?? [newGradRow], []],
    ];
    let index = 0;
    const execute = vi.fn(async (statement: SQL): Promise<object> => {
      const sqlText = render(statement).sql;
      if (sqlText.includes("LOWER(TRIM(c.name)) =")) return [[], []];
      if (sqlText.includes("SELECT DISTINCT j.locations")) return [options.vocabulary ?? [], []];
      return replies[index++] ?? [[], []];
    });
    const presentCompanyIds = vi.fn(async (): Promise<ReadonlySet<number>> => new Set<number>());
    const presentCompanyIdsAll = vi.fn(async (): Promise<ReadonlySet<number>> => new Set<number>());
    const snapshot: JobExplorerSnapshot = { execute, presentCompanyIds, presentCompanyIdsAll };
    const readSnapshot = vi.fn(async <T>(read: (source: JobExplorerSnapshot) => Promise<T>): Promise<T> => read(snapshot));
    const database: JobExplorerDatabase = { readSnapshot };
    return { store: createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver }), execute };
  }

  it.each(["new grad", "software engineer grad", "engineer mid", "mid grad"])(
    "D-810: q=%j searches the typed words with no split and no company lookup", async q => {
      const test = careerStageStore({ total: 1 });
      const result = await test.store.results(query({ q }));
      expect(result.total).toBe(1);
      expect(result.splitQuery).toBeUndefined();
      expect(result.splitLocation).toBeUndefined();
      const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
      expect(statements.some(statement => statement.sql.includes("LOWER(TRIM(c.name)) ="))).toBe(false);
    });

  it("D-810: q=new grad answers the same catalog jobs as an explicit location with no split", async () => {
    const typed = careerStageStore({ total: 142, rows: [newGradRow] });
    const located = careerStageStore({
      total: 142, rows: [newGradRow], vocabulary: [{ locations: '["India"]', workMode: "hybrid" }],
    });
    const freeResult = await typed.store.results(query({ q: "new grad" }));
    const locationResult = await located.store.results(query({ q: "new grad", location: "India" }));
    expect(freeResult.total).toBe(locationResult.total);
    expect(freeResult.jobs.map(job => job.id)).toEqual(locationResult.jobs.map(job => job.id));
    expect(freeResult.jobs[0]?.title).toBe("New Grad Software Engineer");
    expect(freeResult.splitQuery).toBeUndefined();
    expect(freeResult.splitLocation).toBeUndefined();
    expect(locationResult.splitQuery).toBeUndefined();
    expect(locationResult.splitLocation).toBeUndefined();
  });

  it("D-810: q=engineer mid answers the same as q=engineer and returns no split", async () => {
    const mid = careerStageStore({ total: 11_869, rows: [engineerRow] });
    const plain = careerStageStore({ total: 11_869, rows: [engineerRow] });
    const midResult = await mid.store.results(query({ q: "engineer mid" }));
    const plainResult = await plain.store.results(query({ q: "engineer" }));
    expect(midResult.total).toBe(plainResult.total);
    expect(midResult.jobs.map(job => job.id)).toEqual(plainResult.jobs.map(job => job.id));
    expect(midResult.splitQuery).toBeUndefined();
    expect(midResult.splitLocation).toBeUndefined();
  });

  it("D-810: q=new grad in india still splits the place India", async () => {
    const test = careerStageStore({
      total: 1, rows: [newGradRow], vocabulary: [{ locations: '["India"]', workMode: "hybrid" }],
    });
    const result = await test.store.results(query({ q: "new grad in india" }));
    expect(result.splitQuery).toBe("new grad");
    expect(result.splitLocation).toBe("india");
  });
});

describe("SEARCH-leading-place-query (D-815): a leading place plus role words applies the Location filter", () => {
  it.each([
    ["bengaluru engineer", "engineer", "bengaluru", '["Bengaluru"]'],
    ["Bengaluru software engineer", "software engineer", "Bengaluru", '["Bengaluru"]'],
    ["india designer", "designer", "india", '["India"]'],
    ["Dublin engineer", "engineer", "Dublin", '["Dublin"]'],
  ] as const)("q=%j splits %j with splitLocation %j and searches that place's jobs", async (q, splitQuery, splitLocation, stored) => {
    const test = fixture({ total: 10, vocabulary: [{ locations: stored, workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(10);
    expect(result.splitQuery).toBe(splitQuery);
    expect(result.splitLocation).toBe(splitLocation);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
  });

  it("treats locDefault=1 as only the connection default so the leading place wins", async () => {
    const test = fixture({ total: 4, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "bengaluru engineer", location: "India", locDefault: "1" }));
    expect(result.total).toBe(4);
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("bengaluru");
  });

  it.each([
    ["london engineer", "engineer", "london"],
    ["bengaluru software engineer", "software engineer", "bengaluru"],
  ] as const)("a connection-default ranked place does not block the leading place in %j", async (q, splitQuery, splitLocation) => {
    const place = { loc: "India", locDefault: "1" as const };
    const test = fixture({ total: 485, vocabulary: [{ locations: JSON.stringify([splitLocation]), workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(jobsResultsQuerySchema.parse({ q, ...place }));
    expect(result.splitQuery).toBe(splitQuery);
    expect(result.splitLocation).toBe(splitLocation);
    expect(result.locationTotal).toBeUndefined();
  });

  it("a connection-default ranked place searches the same plan as the explicit Location filter", async () => {
    const splitTest = fixture({ total: 485, vocabulary: [{ locations: '["london"]', workMode: "hybrid" }] });
    splitTest.execute.mockResolvedValueOnce([[], []]);
    const split = await splitTest.store.results(jobsResultsQuerySchema.parse({ q: "london engineer", loc: "India", locDefault: "1" }));
    const explicitTest = fixture({ total: 485, vocabulary: [{ locations: '["london"]', workMode: "hybrid" }] });
    const explicit = await explicitTest.store.results(jobsResultsQuerySchema.parse({ q: "engineer", location: "london" }));
    const splitStatements = splitTest.execute.mock.calls.map(([statement]) => render(statement));
    const explicitStatements = explicitTest.execute.mock.calls.map(([statement]) => render(statement));
    expect(split.splitQuery).toBe("engineer");
    expect(split.splitLocation).toBe("london");
    expect(split.locationTotal).toBeUndefined();
    expect(explicit.splitLocation).toBeUndefined();
    expect(splitStatements.slice(1)).toEqual(explicitStatements);
  });

  it("lets a connection-default ranked place not block the trailing and place-only splits", async () => {
    const place = { loc: "India", locDefault: "1" as const };
    const trailing = fixture({ total: 485, vocabulary: [{ locations: '["London"]', workMode: "hybrid" }] });
    trailing.execute.mockResolvedValueOnce([[], []]);
    const trailingResult = await trailing.store.results(jobsResultsQuerySchema.parse({ q: "engineer in london", ...place }));
    expect(trailingResult.splitQuery).toBe("engineer");
    expect(trailingResult.splitLocation).toBe("london");
    const placeOnly = fixture({ total: 908, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    placeOnly.execute.mockResolvedValueOnce([[], []]);
    const placeOnlyResult = await placeOnly.store.results(jobsResultsQuerySchema.parse({ q: "jobs in bengaluru", ...place }));
    expect(placeOnlyResult.splitPlaceOnly).toBe(true);
    expect(placeOnlyResult.splitQuery).toBeUndefined();
    expect(placeOnlyResult.splitLocation).toBe("bengaluru");
  });

  it("keeps an explicit chosen ranked place (loc without locDefault) over a leading place", async () => {
    const test = fixture({ total: 5, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    const result = await test.store.results(jobsResultsQuerySchema.parse({ q: "bengaluru engineer", loc: "India" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
  });

  it("keeps an explicit location the seeker chose over a leading place", async () => {
    const test = fixture({ total: 5, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    const result = await test.store.results(query({ q: "bengaluru engineer", location: "India" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("SELECT DISTINCT j.locations");
    expect(statements[0]?.sql).not.toContain("LOWER(TRIM(c.name)) =");
  });

  it("keeps a company whose own name starts with a place whole", async () => {
    const test = fixture({ total: 1 });
    test.execute.mockResolvedValueOnce([[{ id: 9 }], []]);
    const result = await test.store.results(query({ q: "bengaluru engineer" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
  });

  it("leaves a query with no leading place unchanged", async () => {
    const test = fixture({ total: 2 });
    const result = await test.store.results(query({ q: "engineer" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).not.toContain("LOWER(TRIM(c.name)) =");
  });

  it("composes the leading place with the job-search-word strip", async () => {
    const test = fixture({ total: 4, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "bengaluru engineer jobs" }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("bengaluru");
    expect(result.total).toBe(4);
  });

  it("keeps jobs in bengaluru and remote engineer on their existing splits", async () => {
    const jobsIn = fixture({ total: 908, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    jobsIn.execute.mockResolvedValueOnce([[], []]);
    const placeOnly = await jobsIn.store.results(query({ q: "jobs in bengaluru" }));
    expect(placeOnly.splitPlaceOnly).toBe(true);
    expect(placeOnly.splitQuery).toBeUndefined();
    expect(placeOnly.splitLocation).toBe("bengaluru");
    const remote = fixture({ total: 10, filtered: ["workModes"] });
    const remoteResult = await remote.store.results(query({ q: "remote engineer" }));
    expect(remoteResult.splitWorkMode).toBe("remote");
    expect(remoteResult.splitQuery).toBe("engineer");
    expect(remoteResult.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-employment-type-jobs-query (D-812): bare employment-type phrases apply the employmentType filter", () => {
  it.each([
    ["full time", "full_time", 13268],
    ["full-time", "full_time", 13268],
    ["fulltime", "full_time", 13268],
    ["part time", "part_time", 232],
    ["part-time", "part_time", 232],
    ["parttime", "part_time", 232],
    ["temporary", "temporary", 40],
    ["temp", "temporary", 40],
    ["internship", "internship", 235],
    ["internships", "internship", 235],
  ] as const)("D-812: q=%j sets employmentType=%s with no title words and splitEmploymentType", async (q, type, total) => {
    const test = fixture({ total, filtered: ["employmentTypes"] });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitEmploymentType).toBe(type);
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.sql).toContain("j.employmentType = ?");
    expect(page.params).toContain(type);
    expect(page.sql).not.toContain("j.title LIKE");
  });

  it("D-812: contract alone sets employmentType=contract with no splitQuery", async () => {
    const test = fixture({ total: 583, filtered: ["employmentTypes"] });
    const result = await test.store.results(query({ q: "contract" }));
    expect(result.splitEmploymentType).toBe("contract");
    expect(result.splitQuery).toBeUndefined();
  });

  it.each([
    ["contract jobs", "contract", 583],
    ["contract roles", "contract", 583],
    ["internship jobs", "internship", 235],
  ] as const)("D-812: q=%j strips the job word and sets employmentType=%s", async (q, type, total) => {
    const test = fixture({ total, filtered: ["employmentTypes"] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.splitEmploymentType).toBe(type);
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.sql).toContain("j.employmentType = ?");
    expect(page.params).toContain(type);
  });

  it("D-812: temporary work sets temporary with no splitQuery", async () => {
    const test = fixture({ total: 40, filtered: ["employmentTypes"] });
    const result = await test.store.results(query({ q: "temporary work" }));
    expect(result.splitEmploymentType).toBe("temporary");
    expect(result.splitQuery).toBeUndefined();
  });

  it("D-812: full time jobs in india sets employmentType full_time and location india with no title words", async () => {
    const test = fixture({ total: 209, filtered: ["employmentTypes"], vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "full time jobs in india" }));
    expect(result.splitEmploymentType).toBe("full_time");
    expect(result.splitLocation).toBe("india");
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(209);
  });

  it("D-812: an explicit employmentType wins and the words stay a title search", async () => {
    const test = fixture({ total: 10, filtered: ["employmentTypes"] });
    const result = await test.store.results(query({ q: "full time", employmentType: "contract" }));
    expect(result.splitEmploymentType).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.params).toContain("contract");
    expect(page.params).not.toContain("full_time");
    expect(page.params.some(param => String(param).includes("full"))).toBe(true);
  });

  it.each(["contract manager", "temporary assistant", "internship coordinator"])("D-812: %j stays a title search", async q => {
    const test = fixture({ total: 10 });
    const result = await test.store.results(query({ q }));
    expect(result.splitEmploymentType).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.sql).not.toContain("j.employmentType = ?");
  });
});

describe("SEARCH-remote-work-query (D-830): remote work phrases search the Remote work mode", () => {
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };

  it.each([
    ["remote work engineer", "engineer"],
    ["remote work data analyst", "data analyst"],
    ["remote work software engineer", "software engineer"],
    ["work remote engineer", "engineer"],
  ] as const)("q=%j searches %j with the Remote work mode", async (q, words) => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBe(words);
    expect(result.total).toBe(10);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /remote work|work remote/i.test(String(param))))).toBe(true);
    expect(statements.some(statement => statement.params.some(param => words.split(" ").every(word => String(param).toLowerCase().includes(word))))).toBe(true);
  });

  it.each(["remote work jobs", "remote work roles", "work remote jobs"])("q=%j searches the Remote work mode with splitWorkMode and no splitQuery", async q => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(10);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /remote work|work remote/i.test(String(param))))).toBe(true);
  });

  it.each([
    ["remote work in india", "india", '["India"]'],
    ["remote work jobs in india", "india", '["India"]'],
  ] as const)("q=%j applies the Remote work mode and the Location filter %j with no title words", async (q, place, stored) => {
    const test = fixture({ total: 10, vocabulary: [{ locations: stored, workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(result.total).toBe(10);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
  });

  it("keeps an explicit work mode or place as typed", async () => {
    const hybrid = fixture({ total: 10, filtered: ["workModes"] });
    const kept = await hybrid.store.results(query({ q: "remote work engineer", workMode: "hybrid" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitQuery).toBeUndefined();
    const placed = fixture({ total: 10, vocabulary: [{ locations: '["London"]', workMode: "hybrid" }] });
    const located = await placed.store.results(query({ q: "remote work engineer", location: "London" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitQuery).toBeUndefined();
  });

  it("lets the phrase win over the connection's country default (locDefault=1)", async () => {
    const test = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "remote work data analyst", location: "India", locDefault: "1" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBe("data analyst");
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
  });

  it("keeps remote work alone, remote data analyst and remote jobs unchanged", async () => {
    const bare = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const work = await bare.store.results(query({ q: "remote work" }));
    expect(work.splitWorkMode).toBe("remote");
    expect(work.splitQuery).toBeUndefined();
    const analyst = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const data = await analyst.store.results(query({ q: "remote data analyst" }));
    expect(data.splitQuery).toBe("data analyst");
    expect(data.splitWorkMode).toBe("remote");
    const jobs = fixture({ total: 10, filtered: ["workModes"], facets: remoteFacets() });
    const remoteJobs = await jobs.store.results(query({ q: "remote jobs" }));
    expect(remoteJobs.splitWorkMode).toBe("remote");
    expect(remoteJobs.splitQuery).toBeUndefined();
  });
});

describe("SEARCH-remote-place-order (D-833): a place-first remote phrase reads the Remote work mode in that place", () => {
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };

  it.each([
    ["bengaluru remote jobs", "bengaluru", '["Bengaluru"]'],
    ["Bengaluru remote openings", "Bengaluru", '["Bengaluru"]'],
    ["india remote roles", "india", '["India"]'],
    ["dublin remote jobs", "dublin", '["Dublin"]'],
  ] as const)("q=%j reads the Remote work mode in %j with no title words", async (q, place, stored) => {
    const test = fixture({ total: 11, vocabulary: [{ locations: stored, workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(11);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /remote jobs|remote roles|remote openings|bengaluru remote/i.test(String(param))))).toBe(true);
  });

  it.each([
    ["bengaluru remote engineer", "engineer", "bengaluru", '["Bengaluru"]', 3],
    ["dublin remote data analyst", "data analyst", "dublin", '["Dublin"]', 2],
  ] as const)("q=%j searches %j with the Remote work mode in %j", async (q, words, place, stored, total) => {
    const test = fixture({ total, vocabulary: [{ locations: stored, workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBe(words);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.some(statement => statement.params.some(param => words.split(" ").every(word => String(param).toLowerCase().includes(word))))).toBe(true);
  });

  it("lets the typed place win over the connection's country default (locDefault=1)", async () => {
    const test = fixture({ total: 3, vocabulary: [{ locations: '["Bengaluru"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "bengaluru remote engineer", location: "India", locDefault: "1" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("bengaluru");
    expect(result.splitQuery).toBe("engineer");
  });

  it("keeps an explicit work mode or place as typed", async () => {
    const hybrid = fixture({ total: 10, filtered: ["workModes"] });
    hybrid.execute.mockResolvedValueOnce([[], []]);
    const kept = await hybrid.store.results(query({ q: "bengaluru remote jobs", workMode: "hybrid" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitLocation).toBeUndefined();
    const placed = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    placed.execute.mockResolvedValueOnce([[], []]);
    const located = await placed.store.results(query({ q: "bengaluru remote jobs", location: "India" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitLocation).toBeUndefined();
  });

  it("keeps remote jobs in bengaluru (D-798), jobs in bengaluru (D-795) and a company word unchanged", async () => {
    const leading = fixture({ total: 11, vocabulary: [{ locations: '["Bengaluru"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const remoteIn = await leading.store.results(query({ q: "remote jobs in bengaluru" }));
    expect(remoteIn.splitWorkMode).toBe("remote");
    expect(remoteIn.splitLocation).toBe("bengaluru");
    expect(remoteIn.splitQuery).toBeUndefined();
    const placeOnly = fixture({ total: 908, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    placeOnly.execute.mockResolvedValueOnce([[], []]);
    const jobsIn = await placeOnly.store.results(query({ q: "jobs in bengaluru" }));
    expect(jobsIn.splitPlaceOnly).toBe(true);
    expect(jobsIn.splitLocation).toBe("bengaluru");
    expect(jobsIn.splitWorkMode).toBeUndefined();
    const company = fixture({ total: 2 });
    company.execute.mockResolvedValueOnce([[], []]);
    const stripe = await company.store.results(query({ q: "stripe remote jobs" }));
    expect(stripe.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-role-remote-place-query (D-957): a role before remote with a trailing place reads the Remote work mode in that place", () => {
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };

  it.each([
    ["engineer remote jobs in india", "engineer", "india", '["India"]', 23],
    ["software engineer remote jobs in india", "software engineer", "india", '["India"]', 7],
    ["engineer remote jobs in bengaluru", "engineer", "bengaluru", '["Bengaluru"]', 3],
    ["software engineer remote jobs in usa", "software engineer", "usa", '["USA"]', 241],
    ["data analyst remote in india", "data analyst", "india", '["India"]', 2],
    ["engineer remote jobs india", "engineer", "india", '["India"]', 23],
  ] as const)("q=%j searches %j with the Remote work mode in %j", async (q, words, place, stored, total) => {
    const test = fixture({ total, vocabulary: [{ locations: stored, workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBe(words);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.some(statement => statement.params.some(param => words.split(" ").every(word => String(param).toLowerCase().includes(word))))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /remote jobs|in india|remote roles/i.test(String(param))))).toBe(true);
  });

  it("lets the typed place win over the connection's country default (locDefault=1)", async () => {
    const test = fixture({ total: 23, vocabulary: [{ locations: '["India"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "engineer remote jobs in india", location: "India", locDefault: "1" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result.splitQuery).toBe("engineer");
  });

  it("keeps an explicit work mode or place as typed", async () => {
    const hybrid = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }], filtered: ["workModes"] });
    hybrid.execute.mockResolvedValueOnce([[], []]);
    hybrid.execute.mockResolvedValueOnce([[], []]);
    const kept = await hybrid.store.results(query({ q: "engineer remote jobs in india", workMode: "hybrid" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitQuery).not.toBe("engineer");
    const statements = hybrid.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("hybrid"))).toBe(true);
    const placed = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    placed.execute.mockResolvedValueOnce([[], []]);
    const located = await placed.store.results(query({ q: "engineer remote jobs in india", location: "India" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitLocation).toBeUndefined();
    expect(located.splitQuery).not.toBe("engineer");
  });

  it("keeps exact=1 searching the typed words", async () => {
    const test = fixture({ total: 4, vocabulary: [{ locations: '["India"]', workMode: "remote" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "engineer remote jobs in india", exact: "1" }));
    expect(result.splitWorkMode).toBeUndefined();
    expect(result.splitQuery).not.toBe("engineer");
  });

  it("keeps remote in india (D-813), bengaluru remote jobs (D-833), jobs in india (D-795), remote in sales and engineer remote jobs (D-845) unchanged", async () => {
    const leading = fixture({ total: 23, vocabulary: [{ locations: '["India"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const remoteIn = await leading.store.results(query({ q: "remote in india" }));
    expect(remoteIn.splitWorkMode).toBe("remote");
    expect(remoteIn.splitLocation).toBe("india");
    expect(remoteIn.splitQuery).toBeUndefined();
    const placeFirst = fixture({ total: 11, vocabulary: [{ locations: '["Bengaluru"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const placeFirstRemote = await placeFirst.store.results(query({ q: "bengaluru remote jobs" }));
    expect(placeFirstRemote.splitWorkMode).toBe("remote");
    expect(placeFirstRemote.splitLocation).toBe("bengaluru");
    expect(placeFirstRemote.splitQuery).toBeUndefined();
    const placeOnly = fixture({ total: 908, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    placeOnly.execute.mockResolvedValueOnce([[], []]);
    const jobsIn = await placeOnly.store.results(query({ q: "jobs in bengaluru" }));
    expect(jobsIn.splitPlaceOnly).toBe(true);
    expect(jobsIn.splitWorkMode).toBeUndefined();
    const sales = fixture({ total: 2, filtered: ["workModes"], facets: remoteFacets() });
    const remoteInSales = await sales.store.results(query({ q: "remote in sales" }));
    expect(remoteInSales.splitWorkMode).toBe("remote");
    expect(remoteInSales.splitQuery).toBe("in sales");
    expect(remoteInSales.splitLocation).toBeUndefined();
    const noPlace = fixture({ total: 42, vocabulary: [{ locations: '["India","Remote"]', workMode: "hybrid" }] });
    noPlace.execute.mockResolvedValueOnce([[{ slug: "acme", name: "Acme" }], []]);
    const remoteNoPlace = await noPlace.store.results(query({ q: "engineer remote jobs" }));
    expect(remoteNoPlace.splitWorkMode).toBeUndefined();
    expect(remoteNoPlace.splitLocation).toBe("remote");
    expect(remoteNoPlace.splitQuery).toBe("engineer");
  });
});

describe("SEARCH-in-place-remote-query (D-915): an in-place remote phrase reads the Remote work mode in that place", () => {
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };

  it.each([
    ["jobs in india remote", "india", '["India"]'],
    ["jobs in bengaluru remote", "bengaluru", '["Bengaluru"]'],
    ["jobs in dublin remote", "dublin", '["Dublin"]'],
  ] as const)("q=%j reads the Remote work mode in %j with no title words", async (q, place, stored) => {
    const test = fixture({ total: 205, vocabulary: [{ locations: stored, workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(205);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /in india|in bengaluru|in dublin/i.test(String(param))))).toBe(true);
  });

  it.each([
    ["engineer in india remote", "engineer", "india", '["India"]', 23],
    ["engineer in india remote jobs", "engineer", "india", '["India"]', 23],
    ["engineer in bengaluru remote", "engineer", "bengaluru", '["Bengaluru"]', 3],
    ["software engineer in india remote", "software engineer", "india", '["India"]', 7],
  ] as const)("q=%j searches %j with the Remote work mode in %j", async (q, words, place, stored, total) => {
    const test = fixture({ total, vocabulary: [{ locations: stored, workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBe(words);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.some(statement => statement.params.some(param => words.split(" ").every(word => String(param).toLowerCase().includes(word))))).toBe(true);
  });

  it("lets the typed place win over the connection's country default (locDefault=1)", async () => {
    const test = fixture({ total: 23, vocabulary: [{ locations: '["India"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const result = await test.store.results(query({ q: "engineer in india remote", location: "India", locDefault: "1" }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("india");
    expect(result.splitQuery).toBe("engineer");
  });

  it("keeps an explicit work mode or place as typed", async () => {
    const hybrid = fixture({ total: 10, filtered: ["workModes"] });
    // D-896: the "in <tail>" company check reads the listed companies once before the placed search.
    hybrid.execute.mockResolvedValueOnce([[], []]);
    const kept = await hybrid.store.results(query({ q: "engineer in india remote work", workMode: "hybrid" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitLocation).toBeUndefined();
    const placed = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    placed.execute.mockResolvedValueOnce([[], []]);
    const located = await placed.store.results(query({ q: "engineer in india remote work", location: "India" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitLocation).toBeUndefined();
  });

  it("keeps remote in india (D-813), bengaluru remote jobs (D-833), jobs in india (D-795) and engineer in india unchanged", async () => {
    const leading = fixture({ total: 23, vocabulary: [{ locations: '["India"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const remoteIn = await leading.store.results(query({ q: "remote in india" }));
    expect(remoteIn.splitWorkMode).toBe("remote");
    expect(remoteIn.splitLocation).toBe("india");
    expect(remoteIn.splitQuery).toBeUndefined();
    const placeFirst = fixture({ total: 11, vocabulary: [{ locations: '["Bengaluru"]', workMode: "remote" }], filtered: ["workModes"], facets: remoteFacets() });
    const placeFirstRemote = await placeFirst.store.results(query({ q: "bengaluru remote jobs" }));
    expect(placeFirstRemote.splitWorkMode).toBe("remote");
    expect(placeFirstRemote.splitLocation).toBe("bengaluru");
    expect(placeFirstRemote.splitQuery).toBeUndefined();
    const placeOnly = fixture({ total: 908, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    placeOnly.execute.mockResolvedValueOnce([[], []]);
    const jobsIn = await placeOnly.store.results(query({ q: "jobs in bengaluru" }));
    expect(jobsIn.splitPlaceOnly).toBe(true);
    expect(jobsIn.splitLocation).toBe("bengaluru");
    expect(jobsIn.splitWorkMode).toBeUndefined();
    const engineerIn = fixture({ total: 333, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    engineerIn.execute.mockResolvedValueOnce([[], []]);
    const plain = await engineerIn.store.results(query({ q: "engineer in bengaluru" }));
    expect(plain.splitQuery).toBe("engineer");
    expect(plain.splitLocation).toBe("bengaluru");
    expect(plain.splitWorkMode).toBeUndefined();
  });
});

describe("SEARCH-place-space-qualifier (D-856): a space-separated qualifier splits and filters the same place", () => {
  it.each([
    ["engineer in bengaluru india", "bengaluru india", '["Bengaluru"]'],
    ["engineer in dublin ireland", "dublin ireland", '["Dublin"]'],
  ] as const)("q=%j splits %j and searches the place's jobs", async (q, splitLocation, stored) => {
    const test = fixture({ total: 334, vocabulary: [{ locations: stored, workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(334);
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe(splitLocation);
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.slice(1).every(statement => !statement.params.some(param => /bengaluru india|dublin ireland/i.test(String(param))))).toBe(true);
  });

  it("keeps engineer in bengaluru unchanged", async () => {
    const test = fixture({ total: 333, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "engineer in bengaluru" }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("bengaluru");
  });
});

describe("SEARCH-leading-place-space-qualifier (D-967): a place-first query with a space-qualified place", () => {
  const spaceQualifierPlaceResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
      { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
      { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
    ],
    places: [
      { kind: "country", id: 301, name: "United States", asciiName: "United States", aliases: ["United States", "US", "USA"], countryCode: "US", population: 330_000_000 },
      { kind: "country", id: 302, name: "United Kingdom", asciiName: "United Kingdom", aliases: ["United Kingdom", "UK", "GB"], countryCode: "GB", population: 67_000_000 },
      { kind: "country", id: 303, name: "India", asciiName: "India", aliases: ["India", "IN"], countryCode: "IN", population: 1_400_000_000 },
      { kind: "country", id: 304, name: "Canada", asciiName: "Canada", aliases: ["Canada", "CA"], countryCode: "CA", population: 38_000_000 },
      { kind: "country", id: 305, name: "Australia", asciiName: "Australia", aliases: ["Australia", "AU"], countryCode: "AU", population: 26_000_000 },
      { kind: "region", id: 310, name: "Texas", asciiName: "Texas", aliases: [], countryCode: "US", regionCode: "US.TX", population: 0 },
      { kind: "region", id: 311, name: "New York", asciiName: "New York", aliases: [], countryCode: "US", regionCode: "US.NY", population: 0 },
      { kind: "region", id: 312, name: "California", asciiName: "California", aliases: [], countryCode: "US", regionCode: "US.CA", population: 0 },
      { kind: "region", id: 313, name: "England", asciiName: "England", aliases: [], countryCode: "GB", regionCode: "GB.ENG", population: 0 },
      { kind: "region", id: 314, name: "Karnataka", asciiName: "Karnataka", aliases: [], countryCode: "IN", regionCode: "IN.19", population: 0 },
      { kind: "region", id: 315, name: "Ontario", asciiName: "Ontario", aliases: [], countryCode: "CA", regionCode: "CA.ON", population: 0 },
      { kind: "region", id: 316, name: "New South Wales", asciiName: "New South Wales", aliases: [], countryCode: "AU", regionCode: "AU.NSW", population: 0 },
      { kind: "city", id: 320, name: "Austin", asciiName: "Austin", aliases: [], countryCode: "US", regionCode: "US.TX", population: 1_000_000, latitude: 30.27, longitude: -97.74, featureCode: "PPL" },
      { kind: "city", id: 321, name: "New York City", asciiName: "New York City", aliases: ["New York"], countryCode: "US", regionCode: "US.NY", population: 8_000_000, latitude: 40.71, longitude: -74.01, featureCode: "PPL" },
      { kind: "city", id: 322, name: "London", asciiName: "London", aliases: [], countryCode: "GB", regionCode: "GB.ENG", population: 8_900_000, latitude: 51.5, longitude: -0.12, featureCode: "PPL" },
      { kind: "city", id: 323, name: "San Francisco", asciiName: "San Francisco", aliases: [], countryCode: "US", regionCode: "US.CA", population: 800_000, latitude: 37.77, longitude: -122.42, featureCode: "PPL" },
      { kind: "city", id: 324, name: "Bengaluru", asciiName: "Bengaluru", aliases: ["Bangalore"], countryCode: "IN", regionCode: "IN.19", population: 8_495_492, latitude: 12.97, longitude: 77.59, featureCode: "PPL" },
      { kind: "city", id: 325, name: "Toronto", asciiName: "Toronto", aliases: [], countryCode: "CA", regionCode: "CA.ON", population: 2_700_000, latitude: 43.65, longitude: -79.38, featureCode: "PPL" },
      { kind: "city", id: 326, name: "Sydney", asciiName: "Sydney", aliases: [], countryCode: "AU", regionCode: "AU.NSW", population: 5_000_000, latitude: -33.87, longitude: 151.21, featureCode: "PPL" },
    ],
  })));

  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };
  const hybridFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "hybrid", count: 10 }];
    return facets;
  };

  it.each([
    ["austin tx engineer", "austin tx", '["Austin"]', 201],
    ["new york ny engineer", "new york ny", '["New York City"]', 1020],
    ["london uk engineer", "london uk", '["London"]', 485],
    ["san francisco ca engineer", "san francisco ca", '["San Francisco"]', 1790],
    ["bengaluru india engineer", "bengaluru india", '["Bengaluru"]', 333],
    ["toronto on engineer", "toronto on", '["Toronto"]', 233],
    ["sydney nsw engineer", "sydney nsw", '["Sydney"]', 68],
  ] as const)("q=%j searches engineer in %j", async (q, splitLocation, stored, total) => {
    const test = fixture({ total, vocabulary: [{ locations: stored, workMode: "hybrid" }], places: spaceQualifierPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe(splitLocation);
    expect(result.splitWorkMode).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
  });

  it.each([
    ["austin tx hybrid jobs", "hybrid", "austin tx", '["Austin"]', 175],
    ["austin tx remote jobs", "remote", "austin tx", '["Austin"]', 25],
    ["new york ny hybrid jobs", "hybrid", "new york ny", '["New York City"]', 325],
    ["london uk remote jobs", "remote", "london uk", '["London"]', 68],
  ] as const)("q=%j reads the %j work mode in %j with no title words", async (q, mode, splitLocation, stored, total) => {
    const test = fixture({ total, vocabulary: [{ locations: stored, workMode: mode }], filtered: ["workModes"], facets: mode === "remote" ? remoteFacets() : hybridFacets(), places: spaceQualifierPlaceResolver });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitLocation).toBe(splitLocation);
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes(mode))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
  });

  it.each([
    ["austin tx remote engineer", "remote", "austin tx", '["Austin"]', 6],
    ["austin tx hybrid engineer", "hybrid", "austin tx", '["Austin"]', 96],
    ["new york ny hybrid engineer", "hybrid", "new york ny", '["New York City"]', 147],
    ["london uk remote engineer", "remote", "london uk", '["London"]', 17],
  ] as const)("q=%j searches engineer with the %j work mode in %j", async (q, mode, splitLocation, stored, total) => {
    const test = fixture({ total, vocabulary: [{ locations: stored, workMode: mode }], filtered: ["workModes"], facets: mode === "remote" ? remoteFacets() : hybridFacets(), places: spaceQualifierPlaceResolver });
    // The hybrid form splits its leading place after the work-mode phrase; the remote form is read by placeFirstRemoteQuery.
    if (mode === "hybrid") test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitLocation).toBe(splitLocation);
    expect(result.splitQuery).toBe("engineer");
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes(mode))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
  });

  it("q=austin tx jobs stays place-only", async () => {
    const test = fixture({ total: 527, vocabulary: [{ locations: '["Austin"]', workMode: "hybrid" }], places: spaceQualifierPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "austin tx jobs" }));
    expect(result.total).toBe(527);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitLocation).toBe("austin tx");
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitWorkMode).toBeUndefined();
  });

  it("keeps the unqualified leading place and the trailing space-qualified form unchanged", async () => {
    const leading = fixture({ total: 201, vocabulary: [{ locations: '["Austin"]', workMode: "hybrid" }], places: spaceQualifierPlaceResolver });
    leading.execute.mockResolvedValueOnce([[], []]);
    const leadingResult = await leading.store.results(query({ q: "austin engineer" }));
    expect(leadingResult.splitQuery).toBe("engineer");
    expect(leadingResult.splitLocation).toBe("austin");
    const trailing = fixture({ total: 201, vocabulary: [{ locations: '["Austin"]', workMode: "hybrid" }], places: spaceQualifierPlaceResolver });
    trailing.execute.mockResolvedValueOnce([[], []]);
    const trailingResult = await trailing.store.results(query({ q: "engineer in austin tx" }));
    expect(trailingResult.splitQuery).toBe("engineer");
    expect(trailingResult.splitLocation).toBe("austin tx");
  });
});

describe("SEARCH-state-code-place-query (D-963): a bare USPS state code splits as its US region", () => {
  const statePlaceResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
      { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
      { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
    ],
    places: [
      { kind: "country", id: 301, name: "United States", asciiName: "United States", aliases: ["United States", "US", "USA"], countryCode: "US", population: 330_000_000 },
      { kind: "region", id: 310, name: "Texas", asciiName: "Texas", aliases: [], countryCode: "US", regionCode: "US.TX", population: 0 },
      { kind: "region", id: 311, name: "Florida", asciiName: "Florida", aliases: [], countryCode: "US", regionCode: "US.FL", population: 0 },
      { kind: "region", id: 312, name: "New Jersey", asciiName: "New Jersey", aliases: [], countryCode: "US", regionCode: "US.NJ", population: 0 },
      { kind: "region", id: 313, name: "Ohio", asciiName: "Ohio", aliases: [], countryCode: "US", regionCode: "US.OH", population: 0 },
      { kind: "region", id: 314, name: "Michigan", asciiName: "Michigan", aliases: [], countryCode: "US", regionCode: "US.MI", population: 0 },
      { kind: "region", id: 315, name: "California", asciiName: "California", aliases: [], countryCode: "US", regionCode: "US.CA", population: 0 },
      { kind: "region", id: 316, name: "Georgia", asciiName: "Georgia", aliases: [], countryCode: "US", regionCode: "US.GA", population: 0 },
      { kind: "region", id: 317, name: "Washington", asciiName: "Washington", aliases: [], countryCode: "US", regionCode: "US.WA", population: 0 },
      { kind: "region", id: 318, name: "Massachusetts", asciiName: "Massachusetts", aliases: [], countryCode: "US", regionCode: "US.MA", population: 0 },
      { kind: "region", id: 319, name: "Illinois", asciiName: "Illinois", aliases: [], countryCode: "US", regionCode: "US.IL", population: 0 },
      { kind: "region", id: 320, name: "Pennsylvania", asciiName: "Pennsylvania", aliases: [], countryCode: "US", regionCode: "US.PA", population: 0 },
      { kind: "region", id: 321, name: "North Carolina", asciiName: "North Carolina", aliases: [], countryCode: "US", regionCode: "US.NC", population: 0 },
      { kind: "city", id: 330, name: "Austin", asciiName: "Austin", aliases: [], countryCode: "US", regionCode: "US.TX", population: 1_000_000, latitude: 30.27, longitude: -97.74, featureCode: "PPL" },
      { kind: "city", id: 331, name: "Miami", asciiName: "Miami", aliases: [], countryCode: "US", regionCode: "US.FL", population: 450_000, latitude: 25.76, longitude: -80.19, featureCode: "PPL" },
      { kind: "city", id: 332, name: "Newark", asciiName: "Newark", aliases: [], countryCode: "US", regionCode: "US.NJ", population: 310_000, latitude: 40.74, longitude: -74.17, featureCode: "PPL" },
      { kind: "city", id: 333, name: "Columbus", asciiName: "Columbus", aliases: [], countryCode: "US", regionCode: "US.OH", population: 900_000, latitude: 39.96, longitude: -83.0, featureCode: "PPL" },
      { kind: "city", id: 334, name: "Detroit", asciiName: "Detroit", aliases: [], countryCode: "US", regionCode: "US.MI", population: 640_000, latitude: 42.33, longitude: -83.05, featureCode: "PPL" },
      { kind: "city", id: 335, name: "San Francisco", asciiName: "San Francisco", aliases: [], countryCode: "US", regionCode: "US.CA", population: 800_000, latitude: 37.77, longitude: -122.42, featureCode: "PPL" },
      { kind: "city", id: 336, name: "Atlanta", asciiName: "Atlanta", aliases: [], countryCode: "US", regionCode: "US.GA", population: 500_000, latitude: 33.75, longitude: -84.39, featureCode: "PPL" },
      { kind: "city", id: 337, name: "Seattle", asciiName: "Seattle", aliases: [], countryCode: "US", regionCode: "US.WA", population: 750_000, latitude: 47.61, longitude: -122.33, featureCode: "PPL" },
      { kind: "city", id: 338, name: "Boston", asciiName: "Boston", aliases: [], countryCode: "US", regionCode: "US.MA", population: 690_000, latitude: 42.36, longitude: -71.06, featureCode: "PPL" },
      { kind: "city", id: 339, name: "Chicago", asciiName: "Chicago", aliases: [], countryCode: "US", regionCode: "US.IL", population: 2_700_000, latitude: 41.88, longitude: -87.63, featureCode: "PPL" },
      { kind: "city", id: 340, name: "Philadelphia", asciiName: "Philadelphia", aliases: [], countryCode: "US", regionCode: "US.PA", population: 1_600_000, latitude: 39.95, longitude: -75.17, featureCode: "PPL" },
      { kind: "city", id: 341, name: "Charlotte", asciiName: "Charlotte", aliases: [], countryCode: "US", regionCode: "US.NC", population: 900_000, latitude: 35.23, longitude: -80.84, featureCode: "PPL" },
    ],
  })));

  it.each([
    ["engineer in tx", "tx", '["Austin"]', 834],
    ["engineer in fl", "fl", '["Miami"]', 4],
    ["engineer in nj", "nj", '["Newark"]', 14],
    ["engineer in oh", "oh", '["Columbus"]', 6],
    ["engineer in mi", "mi", '["Detroit"]', 49],
    ["engineer in ca", "ca", '["San Francisco"]', 1525],
    ["engineer in ga", "ga", '["Atlanta"]', 5],
    ["engineer in wa", "wa", '["Seattle"]', 227],
    ["engineer in ma", "ma", '["Boston"]', 72],
    ["engineer in il", "il", '["Chicago"]', 99],
    ["engineer in pa", "pa", '["Philadelphia"]', 36],
    ["engineer in nc", "nc", '["Charlotte"]', 23],
  ] as const)("q=%j searches engineer in %j", async (q, splitLocation, stored, total) => {
    const test = fixture({ total, vocabulary: [{ locations: stored, workMode: "hybrid" }], places: statePlaceResolver });
    // ca/ga/ma/il/nc are also gazetteer aliases (Canada, Gabon, Morocco, Israel, New Caledonia), so the
    // company-alias guard reads listed companies once before the split applies.
    if (["ca", "ga", "ma", "il", "nc"].includes(splitLocation)) test.execute.mockResolvedValueOnce([[], []]);
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe(splitLocation);
    expect(result.splitWorkMode).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
  });

  it("keeps a connector and a non-state code as they were", async () => {
    for (const q of ["engineer in", "engineer or"]) {
      const test = fixture({ total: 1, places: statePlaceResolver });
      const result = await test.store.results(query({ q }));
      expect(result.splitQuery, q).toBeUndefined();
      expect(result.splitLocation, q).toBeUndefined();
    }
    const zz = fixture({ total: 1, places: statePlaceResolver });
    zz.execute.mockResolvedValueOnce([[], []]);
    const result = await zz.store.results(query({ q: "engineer in zz" }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-work-mode-place-query (D-857): a place-first hybrid or onsite phrase reads that work mode in that place", () => {
  const modeFacets = (mode: "hybrid" | "onsite") => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: mode, count: 10 }];
    return facets;
  };

  it.each([
    ["bengaluru hybrid jobs", "hybrid", "bengaluru", '["Bengaluru"]', 59],
    ["Bengaluru hybrid roles", "hybrid", "Bengaluru", '["Bengaluru"]', 59],
    ["bengaluru hybrid openings", "hybrid", "bengaluru", '["Bengaluru"]', 59],
    ["new york onsite roles", "onsite", "new york", '["New York"]', 838],
    ["bengaluru onsite jobs", "onsite", "bengaluru", '["Bengaluru"]', 838],
  ] as const)("q=%j reads the %j work mode in %j with no title words", async (q, mode, place, stored, total) => {
    const test = fixture({ total, vocabulary: [{ locations: stored, workMode: mode }], filtered: ["workModes"], facets: modeFacets(mode) });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes(mode))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.every(statement => !statement.params.some(param => /hybrid|onsite/i.test(String(param)) && /jobs|roles|openings/i.test(String(param))))).toBe(true);
  });

  it("keeps a role word beside a place-first phrase as the title search (D-833 form unchanged)", async () => {
    const test = fixture({ total: 46, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }], filtered: ["workModes"], facets: modeFacets("hybrid") });
    // The D-815 leading-place split reads the listed companies once before the placed search.
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "bengaluru hybrid engineer" }));
    expect(result.total).toBe(46);
    expect(result.splitWorkMode).toBe("hybrid");
    expect(result.splitLocation).toBe("bengaluru");
    expect(result.splitQuery).toBe("engineer");
  });

  it("leaves a bare phrase and a non-place word as they were", async () => {
    const bare = fixture({ total: 908, filtered: ["workModes"], facets: modeFacets("hybrid") });
    const hybrid = await bare.store.results(query({ q: "hybrid jobs" }));
    expect(hybrid.splitWorkMode).toBe("hybrid");
    expect(hybrid.splitLocation).toBeUndefined();
    expect(hybrid.splitQuery).toBeUndefined();
    // "gaming" is no place: the words stay the title search in that work mode.
    const word = fixture({ total: 4, filtered: ["workModes"], facets: modeFacets("hybrid") });
    const gaming = await word.store.results(query({ q: "gaming hybrid jobs" }));
    expect(gaming.splitWorkMode).toBe("hybrid");
    expect(gaming.splitLocation).toBeUndefined();
    expect(gaming.splitQuery).toBe("gaming");
  });

  it("keeps an explicit work mode or place as typed", async () => {
    const chosenMode = fixture({ total: 10, filtered: ["workModes"] });
    chosenMode.execute.mockResolvedValueOnce([[], []]);
    const kept = await chosenMode.store.results(query({ q: "bengaluru hybrid jobs", workMode: "onsite" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitLocation).toBeUndefined();
    const chosenPlace = fixture({ total: 10, vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    chosenPlace.execute.mockResolvedValueOnce([[], []]);
    const located = await chosenPlace.store.results(query({ q: "bengaluru hybrid jobs", location: "India" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-bare-place-query (D-862): a bare multi-word place reads as that place with no title words", () => {
  it.each([
    ["san francisco", "san francisco", 4665],
    ["new york", "new york", 3423],
    ["los angeles", "los angeles", 144],
    ["hong kong", "hong kong", 187],
    ["new delhi", "new delhi", 15],
    ["navi mumbai", "navi mumbai", 1],
    ["bay area", "bay area", 4665],
  ] as const)("%j answers the place's jobs with splitPlaceOnly, splitLocation %j and no splitQuery", async (q, place, total) => {
    const test = fixture({ total, vocabulary: [{ locations: JSON.stringify([place]), workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitWorkMode).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const summary = statements.find(statement => statement.sql.includes("COUNT(*) AS total"));
    expect(summary?.params.some(param => String(param).toLowerCase().includes(place))).toBe(true);
  });

  it("keeps engineer in san francisco, single-word places and a listed company's whole name unchanged", async () => {
    const role = fixture({ total: 1790, vocabulary: [{ locations: '["San Francisco"]', workMode: "hybrid" }] });
    role.execute.mockResolvedValueOnce([[], []]);
    const engineer = await role.store.results(query({ q: "engineer in san francisco" }));
    expect(engineer.splitPlaceOnly).toBeUndefined();
    expect(engineer.splitQuery).toBe("engineer");
    expect(engineer.splitLocation).toBe("san francisco");

    const bengaluru = fixture({ total: 13 });
    const single = await bengaluru.store.results(query({ q: "bengaluru" }));
    expect(single.splitPlaceOnly).toBeUndefined();
    expect(single.splitLocation).toBeUndefined();
    expect(single.splitQuery).toBeUndefined();

    const london = fixture({ total: 108 });
    const londonResult = await london.store.results(query({ q: "london" }));
    expect(londonResult.splitPlaceOnly).toBeUndefined();
    expect(londonResult.splitLocation).toBeUndefined();
    expect(londonResult.splitQuery).toBeUndefined();

    const company = fixture({ total: 1 });
    company.execute.mockResolvedValueOnce([[{ id: 9 }], []]);
    const whole = await company.store.results(query({ q: "san francisco" }));
    expect(whole.splitPlaceOnly).toBeUndefined();
    expect(whole.splitLocation).toBeUndefined();
    expect(whole.splitQuery).toBeUndefined();
    const statements = company.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
  });
});

describe("SEARCH-short-country-jobs-query (D-888): a leading two-letter country alias before a job-search word", () => {
  it.each([
    ["uk jobs", "uk"],
    ["us jobs", "us"],
    ["uk roles", "uk"],
    ["uk openings", "uk"],
    ["uk careers", "uk"],
    ["uk vacancies", "uk"],
    ["us roles", "us"],
    ["us openings", "us"],
  ] as const)("%j answers %j's jobs with splitPlaceOnly and splitLocation", async (q, place) => {
    const test = fixture({ total: 1396, vocabulary: [{ locations: '["UK"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(1396);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitWorkMode).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.slice(1).every(statement => !statement.params.some(param => /jobs|roles|openings|careers|vacancies/i.test(String(param))))).toBe(true);
  });

  it("remote jobs uk answers the Remote work mode in the UK with splitLocation uk", async () => {
    const test = fixture({ total: 178, vocabulary: [{ locations: '["UK"]', workMode: "remote" }], filtered: ["workModes"] });
    const result = await test.store.results(query({ q: "remote jobs uk" }));
    expect(result.total).toBe(178);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("uk");
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes("remote"))).toBe(true);
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes('["UK"]'))).toBe(true);
  });

  it.each([
    ["jobs in uk", "uk"],
    ["uk engineer", "uk"],
    ["london jobs", "london"],
    ["uae jobs", "uae"],
    ["engineer in uk", "uk"],
  ] as const)("%j keeps its place split %j", async (q, place) => {
    const test = fixture({ total: 10, vocabulary: [{ locations: '["UK"]', workMode: "remote" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.splitLocation).toBe(place);
  });

  it.each(["remote jobs in uk", "uk remote jobs"])("%j keeps the Remote work mode in the UK", async q => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    const test = fixture({ total: 10, vocabulary: [{ locations: '["UK"]', workMode: "remote" }], filtered: ["workModes"], facets });
    const result = await test.store.results(query({ q }));
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("uk");
  });

  it.each(["qa engineer", "ai engineer"])("%j stays a title search with no place split (D-876)", async q => {
    const test = fixture({ total: 10 });
    const result = await test.store.results(query({ q }));
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitPlaceOnly).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
  });
});

describe("SEARCH-place-alias-group-split (D-897): a shared place alias group reads as its place", () => {
  const modeFacets = (mode: "hybrid" | "onsite" | "remote") => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: mode, count: 10 }];
    return facets;
  };

  it.each([
    ["engineer in bay area", "engineer", "bay area", 1790],
    ["engineer bay area", "engineer", "bay area", 1790],
    ["engineer in the bay area", "engineer", "bay area", 1790],
    ["bay area engineer", "engineer", "bay area", 1790],
  ] as const)("q=%j splits to query %j and location %j", async (q, splitQuery, place, total) => {
    const test = fixture({ total, vocabulary: [{ locations: '["San Francisco"]', workMode: "hybrid" }] });
    // The D-815 leading-place split reads the listed companies once before the placed search.
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitQuery).toBe(splitQuery);
    expect(result.splitLocation).toBe(place);
    expect(result.splitPlaceOnly).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes('["San Francisco"]'))).toBe(true);
  });

  it.each([
    ["jobs in bay area", "bay area", 4662],
    ["bay area jobs", "bay area", 4662],
  ] as const)("q=%j answers the place's jobs with splitPlaceOnly and splitLocation %j", async (q, place, total) => {
    const test = fixture({ total, vocabulary: [{ locations: '["San Francisco"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitPlaceOnly).toBe(true);
    expect(result.splitLocation).toBe(place);
    expect(result.splitQuery).toBeUndefined();
  });

  it.each([
    ["bay area hybrid jobs", "hybrid", 247],
    ["bay area onsite jobs", "onsite", 4139],
  ] as const)("q=%j reads the %j work mode in bay area with no 503", async (q, mode, total) => {
    const test = fixture({ total, vocabulary: [{ locations: '["San Francisco"]', workMode: mode }], filtered: ["workModes"], facets: modeFacets(mode) });
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitWorkMode).toBe(mode);
    expect(result.splitLocation).toBe("bay area");
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitPlaceOnly).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.workMode = ?") && statement.params.includes(mode))).toBe(true);
  });

  it("q=bay area remote jobs reads the Remote work mode in bay area", async () => {
    const test = fixture({ total: 276, vocabulary: [{ locations: '["San Francisco"]', workMode: "remote" }], filtered: ["workModes"], facets: modeFacets("remote") });
    const result = await test.store.results(query({ q: "bay area remote jobs" }));
    expect(result.total).toBe(276);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("bay area");
    expect(result.splitQuery).toBeUndefined();
  });

  it("q=bay area remote engineer reads engineer in bay area with the Remote work mode", async () => {
    const test = fixture({ total: 109, vocabulary: [{ locations: '["San Francisco"]', workMode: "remote" }], filtered: ["workModes"], facets: modeFacets("remote") });
    const result = await test.store.results(query({ q: "bay area remote engineer" }));
    expect(result.total).toBe(109);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBe("bay area");
    expect(result.splitQuery).toBe("engineer");
  });
});

describe("SEARCH-career-stage-level-query (D-892): career-stage phrases map to the level filter", () => {
  it("D-892: q=fresher engineer searches engineer at level 2 with splitQuery and splitLevel", async () => {
    const test = fixture({ total: 301, filtered: ["levels"] });
    const result = await test.store.results(query({ q: "fresher engineer" }));
    expect(result.total).toBe(301);
    expect(result.splitLevel).toBe(2);
    expect(result.splitQuery).toBe("engineer");
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.sql).toContain("j.level = ?");
    expect(page.params).toContain(2);
    expect(page.params.some(param => String(param).toLowerCase().includes("fresher"))).toBe(false);
    expect(page.params.some(param => String(param).toLowerCase().includes("engineer"))).toBe(true);
  });

  it.each([
    ["entry level engineer", 2, "engineer"],
    ["entry-level engineer", 2, "engineer"],
    ["entrylevel engineer", 2, "engineer"],
    ["junior engineer", 2, "engineer"],
    ["software engineer fresher", 2, "software engineer"],
    ["mid level engineer", 4, "engineer"],
    ["mid-level engineer", 4, "engineer"],
    ["midlevel engineer", 4, "engineer"],
  ] as const)("D-892: q=%j maps to level %i with query %j and no place split", async (q, level, kept) => {
    const test = fixture({ total: 50, filtered: ["levels"] });
    const result = await test.store.results(query({ q }));
    expect(result.splitLevel).toBe(level);
    expect(result.splitQuery).toBe(kept);
    expect(result.splitLocation).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.sql).toContain("j.level = ?");
    expect(page.params).toContain(level);
    expect(page.params.some(param => String(param).toLowerCase().split(/\W+/).includes("mid"))).toBe(false);
  });

  it.each([
    ["fresher", 2],
    ["freshers", 2],
    ["entry level", 2],
    ["junior", 2],
    ["mid level", 4],
    ["fresher jobs", 2],
    ["entry level jobs", 2],
    ["mid level roles", 4],
  ] as const)("D-892: q=%j searches level %i with no title words", async (q, level) => {
    const test = fixture({ total: 1200, filtered: ["levels"] });
    if (q.split(" ").some(word => ["jobs", "roles", "openings", "careers"].includes(word))) test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q }));
    expect(result.splitLevel).toBe(level);
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.sql).toContain("j.level = ?");
    expect(page.params).toContain(level);
  });

  it("D-892: fresher engineer in india keeps the India place and sets level 2", async () => {
    const test = fixture({ total: 20, filtered: ["levels"], vocabulary: [{ locations: '["India"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "fresher engineer in india" }));
    expect(result.splitLevel).toBe(2);
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("india");
    expect(result.total).toBe(20);
  });

  it("D-892: an explicit level wins and the typed words stay the title search", async () => {
    const test = fixture({ total: 10, filtered: ["levels"] });
    const result = await test.store.results(query({ q: "fresher engineer", level: 5 }));
    expect(result.splitLevel).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.params).toContain(5);
    expect(page.params.some(param => String(param).toLowerCase().includes("fresher"))).toBe(true);
  });

  it("D-892: exact=1 keeps the typed career-stage words and sets no level", async () => {
    const test = fixture({ total: 0, rows: [] });
    const result = await test.store.results(query({ q: "fresher engineer", exact: "1" }));
    expect(result.splitLevel).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.sql).not.toContain("j.level = ?");
    expect(page.params.some(param => String(param).toLowerCase().includes("fresher"))).toBe(true);
  });

  it.each(["entry clerk", "data entry", "new grad engineer", "graduate engineer", "senior engineer", "intern", "mid engineer"])("D-892: %j stays a title search with no level", async q => {
    const test = fixture({ total: 10 });
    const result = await test.store.results(query({ q }));
    expect(result.splitLevel).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const page = statements[statements.length - 1]!;
    expect(page.sql).not.toContain("j.level = ?");
  });
});

describe("SEARCH-for-connector-query (D-964): for is a connector, not the Fortaleza alias", () => {
  const forPlaceResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
      { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
      { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
    ],
    places: [
      { kind: "country", id: 1, name: "United Kingdom", asciiName: "United Kingdom", aliases: ["United Kingdom", "UK"], countryCode: "GB", population: 67_000_000 },
      { kind: "country", id: 2, name: "Brazil", asciiName: "Brazil", aliases: ["Brazil", "BR"], countryCode: "BR", population: 210_000_000 },
      { kind: "region", id: 10, name: "England", asciiName: "England", aliases: [], countryCode: "GB", regionCode: "GB.ENG", population: 0 },
      { kind: "region", id: 11, name: "Ceará", asciiName: "Ceara", aliases: [], countryCode: "BR", regionCode: "BR.CE", population: 0 },
      { kind: "city", id: 100, name: "London", asciiName: "London", aliases: [], countryCode: "GB", regionCode: "GB.ENG", population: 8_900_000, latitude: 51.5, longitude: -0.12, featureCode: "PPL" },
      { kind: "city", id: 101, name: "Fortaleza", asciiName: "Fortaleza", aliases: ["FOR"], countryCode: "BR", regionCode: "BR.CE", population: 2_700_000, latitude: -3.73, longitude: -38.52, featureCode: "PPL" },
    ],
  })));

  /** Intercepts only the extra company/vocabulary reads the pre-fix Fortaleza split makes. */
  function connectorFixture(options: { vocabulary?: boolean; filtered?: string[] } = {}) {
    const base = companySearchFixture({ places: forPlaceResolver, filtered: options.filtered });
    const execute = vi.fn(async (statement: SQL): Promise<object> => {
      const rendered = render(statement);
      if (rendered.sql.includes("FROM companies c") && !rendered.sql.includes("FROM jobs j")) return [[], []];
      if (rendered.sql.includes("SELECT DISTINCT j.locations AS locations, j.workMode AS workMode")) {
        return options.vocabulary ? [[{ locations: '["London"]', workMode: "hybrid" }], []] : [[], []];
      }
      return base.execute(statement);
    });
    const snapshot: JobExplorerSnapshot = {
      execute,
      presentCompanyIds: vi.fn(async () => new Set<number>()),
      presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
    };
    const database: JobExplorerDatabase = { readSnapshot: read => read(snapshot) };
    const store = createJobExplorerStore({ database: async () => database, now: () => now, places: async () => forPlaceResolver });
    return { store, execute };
  }

  /**
   * The title predicate's whole-word term pattern as the database reads it, for a match test in JS:
   * D-961 makes a LIKE-fallback query carry `jobTitleTermPattern` regexes instead of `%word%` substrings.
   */
  const titleTermMatches = (params: unknown[], text: string) =>
    params.some(param => typeof param === "string" && param.includes("(?<!")
      && new RegExp(param.replaceAll("[:alnum:]", "a-zA-Z0-9"), "i").test(text));

  /** Whether a predicate param searches for `text`, whether it carries a whole-word regex or a `%word%` LIKE. */
  const searchesFor = (params: unknown[], text: string) =>
    params.some(param => typeof param === "string" && (param.includes("(?<!")
      ? new RegExp(param.replaceAll("[:alnum:]", "a-zA-Z0-9"), "i").test(text)
      : param.toLowerCase().includes(text.toLowerCase())));

  it.each(["for software engineer", "for engineer"] as const)("%j does not turn for into the place Fortaleza", async typed => {
    const test = connectorFixture();
    const result = await test.store.results(query({ q: typed }));
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const summary = statements.find(statement => statement.sql.includes("COUNT(*) AS total"))!;
    expect(titleTermMatches(summary.params, "Software Engineer")).toBe(true);
    if (typed.includes("software")) expect(titleTermMatches(summary.params, "Software")).toBe(true);
    expect(summary.params.some(param => typeof param === "string" && param.toLowerCase() === "%for%")).toBe(false);
    expect(jobsResultsResponseSchema.parse(result)).toEqual(result);
  });

  it.each(["engineer for", "software engineer for"] as const)("%j does not split for as a trailing Fortaleza", async typed => {
    const test = connectorFixture();
    const result = await test.store.results(query({ q: typed }));
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
  });

  it.each([
    ["remote jobs for software engineer", "software engineer"],
    ["remote jobs for data analyst", "data analyst"],
    ["remote jobs for designer", "designer"],
    ["remote jobs for product manager", "product manager"],
    ["remote work for data analyst", "data analyst"],
    ["remote jobs for Forbes", "Forbes"],
  ] as const)("%j searches %j in Remote with no for location", async (typed, words) => {
    const test = connectorFixture({ filtered: ["workModes"] });
    const result = await test.store.results(query({ q: typed }));
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBe(words);
    expect(result.splitWorkMode).toBe("remote");
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const summary = statements.find(statement => statement.sql.includes("COUNT(*) AS total"))!;
    for (const word of words.split(" ")) expect(summary.params.some(param => typeof param === "string" && param.toLowerCase().includes(word.toLowerCase()))).toBe(true);
    expect(summary.params.some(param => typeof param === "string" && param.toLowerCase() === "%for%")).toBe(false);
    expect(jobsResultsResponseSchema.parse(result)).toEqual(result);
  });

  it.each(["remote jobs for", "remote work for"] as const)("%j keeps the remaining for as the title search", async typed => {
    const test = connectorFixture({ filtered: ["workModes"] });
    const result = await test.store.results(query({ q: typed }));
    expect(result.splitLocation).toBeUndefined();
    expect(result.splitQuery).toBe("for");
    expect(result.splitWorkMode).toBe("remote");
  });

  it.each([
    ["engineer for stripe", ["engineer"]],
    ["designer for stripe", ["designer"]],
    ["software engineer for stripe", ["software", "engineer"]],
  ] as const)("%j drops for and still searches the role and the company", async (typed, titleWords) => {
    const test = connectorFixture();
    const result = await test.store.results(query({ q: typed }));
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const summary = statements.find(statement => statement.sql.includes("COUNT(*) AS total"))!;
    expect(searchesFor(summary.params, "stripe")).toBe(true);
    for (const word of titleWords) expect(titleTermMatches(summary.params, word)).toBe(true);
    expect(summary.params.some(param => typeof param === "string" && param.toLowerCase() === "%for%")).toBe(false);
    const page = statements.find(statement => statement.sql.includes("LIMIT ? OFFSET ?"))!;
    expect(page.sql).toContain("ORDER BY (LOWER(c.name) LIKE ?) DESC");
    expect(page.params).toContain("%stripe%");
  });

  it("keeps a company whose name contains for whole", async () => {
    const test = connectorFixture();
    await test.store.results(query({ q: "engineer for Forbes" }));
    const statements = test.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const summary = statements.find(statement => statement.sql.includes("COUNT(*) AS total"))!;
    expect(titleTermMatches(summary.params, "Engineer")).toBe(true);
    expect(searchesFor(summary.params, "Forbes")).toBe(true);
    expect(summary.params.some(param => typeof param === "string" && param.toLowerCase() === "%for%")).toBe(false);
  });

  it("keeps the jobs-for control and an explicit work mode unchanged", async () => {
    const jobsFor = connectorFixture();
    const jobsForResult = await jobsFor.store.results(query({ q: "jobs for software engineer" }));
    expect(jobsForResult.splitLocation).toBeUndefined();
    expect(jobsForResult.splitQuery).toBe("software engineer");
    const jobsForStatements = jobsFor.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const jobsForSummary = jobsForStatements.find(statement => statement.sql.includes("COUNT(*) AS total"))!;
    expect(jobsForSummary.params.some(param => typeof param === "string" && param.toLowerCase().includes("software"))).toBe(true);
    expect(jobsForSummary.params.some(param => typeof param === "string" && param.toLowerCase().includes("engineer"))).toBe(true);
    expect(jobsForSummary.params.some(param => typeof param === "string" && param.toLowerCase() === "%for%")).toBe(false);

    const workMode = connectorFixture({ filtered: ["workModes"] });
    const workModeResult = await workMode.store.results(query({ q: "remote jobs for software engineer", workMode: "hybrid" }));
    expect(workModeResult.splitLocation).toBeUndefined();
    expect(workModeResult.splitWorkMode).toBeUndefined();
    const workModeStatements = workMode.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const workModeSummary = workModeStatements.find(statement => statement.sql.includes("COUNT(*) AS total"))!;
    expect(workModeSummary.sql).toContain("j.workMode = ?");
    expect(workModeSummary.params).toContain("hybrid");
  });

  it("keeps an explicit location and exact=1 from inventing a for place", async () => {
    const place = connectorFixture({ vocabulary: true });
    const placeResult = await place.store.results(query({ q: "remote jobs for software engineer", location: "London" }));
    expect(placeResult.splitLocation).toBeUndefined();
    expect(placeResult.splitWorkMode).toBeUndefined();
    const placeStatements = place.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const placeSummary = placeStatements.find(statement => statement.sql.includes("COUNT(*) AS total"))!;
    expect(placeSummary.params).toContain('["London"]');

    const exact = connectorFixture({ filtered: ["workModes"] });
    const exactResult = await exact.store.results(query({ q: "remote jobs for software engineer", exact: "1" }));
    expect(exactResult.splitLocation).toBeUndefined();
    expect(exactResult.splitWorkMode).toBe("remote");
    expect(exactResult.splitQuery).toBe("software engineer");
  });
});

describe("SEARCH-company-place-jobs-query (D-966): a company and a place read as the company's jobs there", () => {
  const listed = [
    { slug: "stripe", name: "Stripe" }, { slug: "google", name: "Google" }, { slug: "meta", name: "Meta" },
    { slug: "openai", name: "OpenAI" }, { slug: "amazon", name: "Amazon" },
  ];
  const placeVocabulary = [{ locations: '["London"]', workMode: "hybrid" }];
  const stripeRow = { ...row(91), companyId: 43, companySlug: "stripe", companyName: "Stripe", locations: '["London"]' };

  it.each([
    ["stripe london jobs", "stripe"],
    ["stripe london careers", "stripe"],
    ["stripe london roles", "stripe"],
    ["london stripe jobs", "stripe"],
    ["london stripe", "stripe"],
    ["london stripe careers", "stripe"],
    ["openai london jobs", "openai"],
    ["london openai jobs", "openai"],
    ["london google jobs", "google"],
    ["london meta jobs", "meta"],
    ["london amazon jobs", "amazon"],
  ] as const)("q=%j answers splitQuery %j in London", async (q, company) => {
    const test = fixture({ total: 43, rows: [stripeRow], vocabulary: placeVocabulary });
    test.execute.mockResolvedValueOnce([listed, []]);
    const result = await test.store.results(query({ q }));
    expect(result.splitQuery).toBe(company);
    expect(result.splitLocation).toBe("london");
    expect(result.total).toBe(43);
    expect(result.jobs.map(job => job.id)).toEqual([91]);
    expect(test.execute).toHaveBeenCalledTimes(8);
  });

  it("q=stripe london jobs answers the same catalog jobs as q=stripe&location=london", async () => {
    const inline = fixture({ total: 43, rows: [stripeRow], vocabulary: placeVocabulary });
    inline.execute.mockResolvedValueOnce([listed, []]);
    const explicit = fixture({ total: 43, rows: [stripeRow], vocabulary: placeVocabulary });
    const inlineResult = await inline.store.results(query({ q: "stripe london jobs" }));
    const explicitResult = await explicit.store.results(query({ q: "stripe", location: "london" }));
    expect(inlineResult.splitQuery).toBe("stripe");
    expect(inlineResult.splitLocation).toBe("london");
    expect(inlineResult.total).toBe(explicitResult.total);
    expect(inlineResult.jobs.map(job => job.id)).toEqual(explicitResult.jobs.map(job => job.id));
  });

  it("q=london stripe answers the same catalog jobs as q=stripe&location=london", async () => {
    const inline = fixture({ total: 43, rows: [stripeRow], vocabulary: placeVocabulary });
    inline.execute.mockResolvedValueOnce([listed, []]);
    const explicit = fixture({ total: 43, rows: [stripeRow], vocabulary: placeVocabulary });
    const inlineResult = await inline.store.results(query({ q: "london stripe" }));
    const explicitResult = await explicit.store.results(query({ q: "stripe", location: "london" }));
    expect(inlineResult.splitQuery).toBe("stripe");
    expect(inlineResult.splitLocation).toBe("london");
    expect(inlineResult.total).toBe(explicitResult.total);
    expect(inlineResult.jobs.map(job => job.id)).toEqual(explicitResult.jobs.map(job => job.id));
  });

  it("keeps q=stripe london unchanged as the company's jobs in London", async () => {
    const test = fixture({ total: 43, rows: [stripeRow], vocabulary: placeVocabulary });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "stripe london" }));
    expect(result.splitQuery).toBe("stripe");
    expect(result.splitLocation).toBe("london");
    expect(result.total).toBe(43);
    expect(test.execute).toHaveBeenCalledTimes(8);
  });

  it.each([
    ["google careers", "Google", "google"],
    ["stripe careers", "Stripe", "stripe"],
  ] as const)("q=%j stays a company query with no place split", async (q, companyName, slug) => {
    const test = companySearchFixture({ checks: [[], [companyName]] });
    test.execute.mockResolvedValueOnce([[{ slug, name: companyName }], []]);
    const result = await test.store.results(query({ q }));
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
  });
});

describe("SEARCH-company-name-place-split (D-979): a whole company name ending in a place alias stays whole", () => {
  const companyNamePlaceResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
      { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
      { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
    ],
    places: [
      { kind: "country", id: 1, name: "United States", asciiName: "United States", aliases: ["United States", "US"], countryCode: "US", population: 330_000_000 },
      { kind: "country", id: 2, name: "India", asciiName: "India", aliases: ["India", "IN"], countryCode: "IN", population: 1_400_000_000 },
      { kind: "country", id: 3, name: "Falkland Islands", asciiName: "Falkland Islands", aliases: ["Falkland Islands", "FK"], countryCode: "FK", population: 3_500 },
      { kind: "country", id: 4, name: "Switzerland", asciiName: "Switzerland", aliases: ["Switzerland", "CH"], countryCode: "CH", population: 8_700_000 },
      { kind: "country", id: 5, name: "United Kingdom", asciiName: "United Kingdom", aliases: ["United Kingdom", "GB"], countryCode: "GB", population: 67_000_000 },
      { kind: "region", id: 300, name: "Texas", asciiName: "Texas", aliases: [], countryCode: "US", regionCode: "US.TX", population: 0 },
      { kind: "region", id: 301, name: "Falkland Islands", asciiName: "Falkland Islands", aliases: [], countryCode: "FK", regionCode: "FK.00", population: 0 },
      { kind: "region", id: 302, name: "North Dakota", asciiName: "North Dakota", aliases: [], countryCode: "US", regionCode: "US.ND", population: 0 },
      { kind: "region", id: 303, name: "Geneva", asciiName: "Geneva", aliases: [], countryCode: "CH", regionCode: "CH.GE", population: 0 },
      { kind: "region", id: 304, name: "England", asciiName: "England", aliases: [], countryCode: "GB", regionCode: "GB.ENG", population: 0 },
      { kind: "region", id: 305, name: "Karnataka", asciiName: "Karnataka", aliases: [], countryCode: "IN", regionCode: "IN.19", population: 0 },
      { kind: "city", id: 200, name: "Sachse", asciiName: "Sachse", aliases: ["Sachs"], countryCode: "US", regionCode: "US.TX", population: 27_000, latitude: 32.97, longitude: -96.59, featureCode: "PPL" },
      { kind: "city", id: 201, name: "Stanley", asciiName: "Stanley", aliases: [], countryCode: "FK", regionCode: "FK.00", population: 2_500, latitude: -51.7, longitude: -57.85, featureCode: "PPL" },
      { kind: "city", id: 202, name: "Fargo", asciiName: "Fargo", aliases: [], countryCode: "US", regionCode: "US.ND", population: 125_000, latitude: 46.88, longitude: -96.79, featureCode: "PPL" },
      { kind: "city", id: 203, name: "Onex", asciiName: "Onex", aliases: ["One"], countryCode: "CH", regionCode: "CH.GE", population: 19_000, latitude: 46.18, longitude: 6.1, featureCode: "PPL" },
      { kind: "city", id: 204, name: "London", asciiName: "London", aliases: [], countryCode: "GB", regionCode: "GB.ENG", population: 8_900_000, latitude: 51.5, longitude: -0.12, featureCode: "PPLC" },
      { kind: "city", id: 205, name: "Bengaluru", asciiName: "Bengaluru", aliases: ["Bangalore"], countryCode: "IN", regionCode: "IN.19", population: 8_495_492, latitude: 12.97, longitude: 77.59, featureCode: "PPL" },
    ],
  })));

  const live = [
    ["goldman sachs", "Goldman Sachs"],
    ["morgan stanley", "Morgan Stanley"],
    ["wells fargo", "Wells Fargo"],
    ["capital one", "Capital One"],
    ["bank of america", "Bank of America"],
  ] as const;

  it.each(live)("%j stays whole when discovery names %j", async (typed, companyName) => {
    const discover = vi.fn(async () => ({ companies: [{ name: companyName }] }));
    const test = fixture({ total: 1, places: companyNamePlaceResolver, discover });
    const result = await test.store.results(query({ q: typed }));
    expect(discover).toHaveBeenCalledWith(typed);
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
    expect(result.total).toBe(1);
  });

  it("still splits the live strings when discovery names no company", async () => {
    const test = fixture({ total: 1, places: companyNamePlaceResolver, vocabulary: [{ locations: '["Sachs"]', workMode: "hybrid" }] });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "goldman sachs" }));
    expect(result.splitQuery).toBe("goldman");
    expect(result.splitLocation).toBe("sachs");
  });

  it("keeps the real place splits unchanged and does not call discovery for them", async () => {
    const discover = vi.fn(async () => ({ companies: [] }));
    const london = fixture({ total: 3, places: companyNamePlaceResolver, discover, vocabulary: [{ locations: '["London"]', workMode: "hybrid" }] });
    london.execute.mockResolvedValueOnce([[], []]);
    const londonResult = await london.store.results(query({ q: "london engineer" }));
    expect(londonResult.splitQuery).toBe("engineer");
    expect(londonResult.splitLocation).toBe("london");
    const bengaluru = fixture({ total: 4, places: companyNamePlaceResolver, discover, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }] });
    bengaluru.execute.mockResolvedValueOnce([[], []]);
    const bengaluruResult = await bengaluru.store.results(query({ q: "engineer in bengaluru" }));
    expect(bengaluruResult.splitQuery).toBe("engineer");
    expect(bengaluruResult.splitLocation).toBe("bengaluru");
    expect(discover).not.toHaveBeenCalled();
  });
});

describe("SEARCH-place-typo-query (D-960): a misspelled place in the query answers that place's jobs", () => {
  const typoPlaceResolver: JobPlaceResolver = createJobPlaceResolver(createGazetteer(gazetteerSchema.parse({
    version: 1, attribution: "Place data: GeoNames", license: "https://creativecommons.org/licenses/by/4.0/",
    modified: "Filtered, normalized and coordinates rounded to two decimals.",
    sources: [
      { file: "cities15000.zip", url: "https://download.geonames.org/export/dump/cities15000.zip", sha256: "b".repeat(64) },
      { file: "admin1CodesASCII.txt", url: "https://download.geonames.org/export/dump/admin1CodesASCII.txt", sha256: "b".repeat(64) },
      { file: "countryInfo.txt", url: "https://download.geonames.org/export/dump/countryInfo.txt", sha256: "b".repeat(64) },
    ],
    places: [
      { kind: "country", id: 1, name: "India", asciiName: "India", aliases: ["India", "IN"], countryCode: "IN", population: 1_400_000_000 },
      { kind: "country", id: 2, name: "Germany", asciiName: "Germany", aliases: ["Germany", "DE"], countryCode: "DE", population: 83_000_000 },
      { kind: "region", id: 10, name: "Karnataka", asciiName: "Karnataka", aliases: [], countryCode: "IN", regionCode: "IN.19", population: 0 },
      { kind: "region", id: 11, name: "Telangana", asciiName: "Telangana", aliases: [], countryCode: "IN", regionCode: "IN.40", population: 0 },
      { kind: "region", id: 12, name: "Berlin", asciiName: "Berlin", aliases: [], countryCode: "DE", regionCode: "DE.16", population: 0 },
      { kind: "city", id: 100, name: "Bengaluru", asciiName: "Bengaluru", aliases: ["Bangalore"], countryCode: "IN", regionCode: "IN.19", population: 8_495_492, latitude: 12.97, longitude: 77.59, featureCode: "PPL" },
      { kind: "city", id: 101, name: "Hyderabad", asciiName: "Hyderabad", aliases: [], countryCode: "IN", regionCode: "IN.40", population: 6_993_262, latitude: 17.38, longitude: 78.47, featureCode: "PPL" },
      { kind: "city", id: 102, name: "Berlin", asciiName: "Berlin", aliases: [], countryCode: "DE", regionCode: "DE.16", population: 3_426_354, latitude: 52.52, longitude: 13.4, featureCode: "PPLC" },
    ],
  })));

  it.each([
    ["engineer in banglore", "bengaluru", '["Bengaluru"]'],
    ["engineer in hyderbad", "hyderabad", '["Hyderabad"]'],
    ["engineer in berln", "berlin", '["Berlin"]'],
  ] as const)("q=%j answers the same total as q=engineer&location=%j with splitQuery and splitLocation", async (q, place, stored) => {
    const inline = fixture({ total: 333, vocabulary: [{ locations: stored, workMode: "hybrid" }], places: typoPlaceResolver });
    inline.execute.mockResolvedValueOnce([[], []]);
    inline.execute.mockResolvedValueOnce([[], []]);
    const inlineResult = await inline.store.results(query({ q }));
    const explicit = fixture({ total: 333, vocabulary: [{ locations: stored, workMode: "hybrid" }], places: typoPlaceResolver });
    const explicitResult = await explicit.store.results(query({ q: "engineer", location: place }));
    expect(inlineResult.total).toBe(explicitResult.total);
    expect(inlineResult.splitQuery).toBe("engineer");
    expect(inlineResult.splitLocation).toBe(place);
    expect(explicitResult.splitLocation).toBeUndefined();
    const statements = inline.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(statements.some(statement => statement.sql.includes("j.locations in") && statement.params.includes(stored))).toBe(true);
    expect(statements.filter(statement => statement.params.some(param => /banglore|hyderbad|berln/i.test(String(param))))
      .every(statement => statement.sql.includes("LOWER(c.name) LIKE") || statement.sql.includes("LOWER(TRIM(c.name)) ="))).toBe(true);
  });

  it("keeps q=engineer in bengaluru unchanged", async () => {
    const test = fixture({ total: 333, vocabulary: [{ locations: '["Bengaluru"]', workMode: "hybrid" }], places: typoPlaceResolver });
    test.execute.mockResolvedValueOnce([[], []]);
    const result = await test.store.results(query({ q: "engineer in bengaluru" }));
    expect(result.splitQuery).toBe("engineer");
    expect(result.splitLocation).toBe("bengaluru");
    expect(result.total).toBe(333);
  });
});

describe("SEARCH-region-phrase-query (D-958): a trailing region phrase answers the Location filter's jobs", () => {
  it.each([
    ["engineer in north america", "engineer", "north america"],
    ["software engineer in north america", "software engineer", "north america"],
    ["engineer in south america", "engineer", "south america"],
    ["engineer in central america", "engineer", "central america"],
    ["engineer in middle east", "engineer", "middle east"],
    ["engineer in latin america", "engineer", "latin america"],
  ] as const)("q=%j answers the same catalog jobs as q=%j&location=%j with splitQuery %j", async (q, role, place) => {
    const options = () => ({ total: 10, vocabulary: [{ locations: `["${place}"]`, workMode: "hybrid" }] });
    const splitTest = fixture(options());
    splitTest.execute.mockResolvedValueOnce([[], []]);
    const split = await splitTest.store.results(query({ q }));
    const explicitTest = fixture(options());
    const explicit = await explicitTest.store.results(query({ q: role, location: place }));
    expect(split.splitQuery).toBe(role);
    expect(split.splitLocation).toBe(place);
    expect(split.total).toBe(10);
    expect(explicit.splitQuery).toBeUndefined();
    expect(explicit.splitLocation).toBeUndefined();
    expect(explicit.total).toBe(split.total);
    const splitStatements = splitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    const explicitStatements = explicitTest.execute.mock.calls.map(([statement]) => render(statement as SQL));
    expect(splitStatements[0]?.sql).toContain("LOWER(TRIM(c.name)) =");
    expect(splitStatements.slice(1)).toEqual(explicitStatements);
  });
});

describe("SEARCH-company-remote-role-query (D-971): a listed company before remote reads the Remote work mode with the role", () => {
  const listed = [
    { slug: "stripe", name: "Stripe" }, { slug: "google", name: "Google" }, { slug: "meta", name: "Meta" },
    { slug: "openai", name: "OpenAI" }, { slug: "amazon", name: "Amazon" },
  ];
  const remoteFacets = () => {
    const facets = DEFAULT_FACETS();
    facets[2] = [{ value: "remote", count: 10 }];
    return facets;
  };
  const remoteStripeRow = { ...row(91), companyId: 43, companySlug: "stripe", companyName: "Stripe", title: "Software Engineer", workMode: "remote" };

  it.each([
    ["stripe remote software engineer", "stripe software engineer", 3],
    ["stripe remote engineer", "stripe engineer", 14],
    ["stripe remote product manager", "stripe product manager", 21],
  ] as const)("q=%j searches %j in the Remote work mode (%i)", async (q, words, total) => {
    const test = fixture({ total, rows: [remoteStripeRow], filtered: ["workModes"], facets: remoteFacets() });
    test.execute.mockResolvedValueOnce([listed, []]);
    const result = await test.store.results(query({ q }));
    expect(result.total).toBe(total);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitQuery).toBe(words);
    expect(result.splitLocation).toBeUndefined();
    expect(result.jobs.map(job => job.id)).toEqual([91]);
    expect(test.execute).toHaveBeenCalledTimes(7);
  });

  it("q=stripe remote software engineer matches q=stripe software engineer&workMode=remote", async () => {
    const inline = fixture({ total: 3, rows: [remoteStripeRow], filtered: ["workModes"], facets: remoteFacets() });
    inline.execute.mockResolvedValueOnce([listed, []]);
    const explicit = fixture({ total: 3, rows: [remoteStripeRow], filtered: ["workModes"], facets: remoteFacets() });
    const inlineResult = await inline.store.results(query({ q: "stripe remote software engineer" }));
    const explicitResult = await explicit.store.results(query({ q: "stripe software engineer", workMode: "remote" }));
    expect(inlineResult.splitWorkMode).toBe("remote");
    expect(inlineResult.splitQuery).toBe("stripe software engineer");
    expect(inlineResult.splitLocation).toBeUndefined();
    expect(inlineResult.total).toBe(explicitResult.total);
    expect(inlineResult.jobs.map(job => job.id)).toEqual(explicitResult.jobs.map(job => job.id));
  });

  it("keeps a non-listed first word unchanged and does not split it as a company", async () => {
    const test = fixture({ total: 2, rows: [remoteStripeRow] });
    test.execute.mockResolvedValueOnce([listed, []]);
    const result = await test.store.results(query({ q: "software remote engineer" }));
    expect(result.splitWorkMode).toBeUndefined();
    expect(result.splitQuery).toBeUndefined();
    expect(result.splitLocation).toBeUndefined();
  });

  it("keeps an explicit work mode as typed", async () => {
    const hybrid = fixture({ total: 10, rows: [remoteStripeRow], filtered: ["workModes"], facets: remoteFacets() });
    const kept = await hybrid.store.results(query({ q: "stripe remote software engineer", workMode: "hybrid" }));
    expect(kept.splitWorkMode).toBeUndefined();
    expect(kept.splitQuery).toBeUndefined();
  });

  it("keeps an explicit location as typed", async () => {
    const placed = fixture({ total: 10, rows: [remoteStripeRow], vocabulary: [{ locations: '["India"]', workMode: "remote" }] });
    const located = await placed.store.results(query({ q: "stripe remote software engineer", location: "India" }));
    expect(located.splitWorkMode).toBeUndefined();
    expect(located.splitQuery).toBeUndefined();
  });

  it("keeps stripe remote jobs on the D-966 company-in-place split with no Remote work mode", async () => {
    const test = fixture({ total: 110, rows: [remoteStripeRow], vocabulary: [{ locations: '["Remote"]', workMode: "remote" }] });
    test.execute.mockResolvedValueOnce([listed, []]);
    const result = await test.store.results(query({ q: "stripe remote jobs" }));
    expect(result.splitQuery).toBe("stripe");
    expect(result.splitLocation).toBe("remote");
    expect(result.splitWorkMode).toBeUndefined();
    expect(result.total).toBe(110);
  });
});

describe("JOBS-cache-log-key-privacy (D-160000000000): the JOBS_CACHE_LOG line carries a fingerprint, never the query words", () => {
  const PREFIX = "[jobs-cache] ";
  const QUERY_TEXT = /visa|sponsorship|relocation|dublin|acme|health|salary|negotiation|coaching|bengaluru|beta|labs/i;
  const cacheRawLines = (log: { mock: { calls: unknown[][] } }): string[] => log.mock.calls
    .map(call => call.map(value => String(value)).join(" "))
    .filter(line => line.startsWith(PREFIX));
  const parseCacheLine = (raw: string): Record<string, unknown> => JSON.parse(raw.slice(PREFIX.length)) as Record<string, unknown>;

  it("with JOBS_CACHE_LOG on, the logged line is a short fingerprint with no query words, location or company text", async () => {
    const sameQueryStore = fixture({ total: 1, rows: [row()], pages: 2, vocabulary: [{ locations: '["Dublin"]', workMode: "onsite" }] });
    const otherQueryStore = fixture({ total: 1, rows: [row()], pages: 1, vocabulary: [{ locations: '["Bengaluru"]', workMode: "onsite" }] });
    const previous = process.env.JOBS_CACHE_LOG;
    process.env.JOBS_CACHE_LOG = "1";
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const repeated = query({ q: "visa sponsorship relocation", location: "Dublin", company: ["acme"] });
      await sameQueryStore.store.results(repeated);
      await sameQueryStore.store.results(repeated);
      await otherQueryStore.store.results(query({ q: "salary negotiation coaching", location: "Bengaluru", company: ["beta"] }));
      const raw = cacheRawLines(log);
      expect(raw).toHaveLength(3);
      for (const line of raw) expect(line).not.toMatch(QUERY_TEXT);
      const lines = raw.map(parseCacheLine);
      expect(lines[0]?.state).toBe("miss_absent");
      expect(lines[1]?.state).toBe("hit");
      expect(lines[2]?.state).toBe("miss_absent");
      expect(lines[0]?.key).toMatch(/^[0-9a-f]{12}$/);
      expect(lines[1]?.key).toBe(lines[0]?.key);
      expect(lines[2]?.key).not.toBe(lines[0]?.key);
      expect(lines[0]).toMatchObject({ sizeBefore: 0, size: 1, ageMs: null, ttlMs: JOB_EXPLORER_FACET_CACHE_TTL_MS });
      expect(lines[1]).toMatchObject({ sizeBefore: 1, size: 1, ageMs: 0, ttlMs: JOB_EXPLORER_FACET_CACHE_TTL_MS });
      expect(typeof lines[0]?.pid).toBe("number");
      expect(typeof lines[0]?.uptimeMs).toBe("number");
    } finally {
      log.mockRestore();
      if (previous === undefined) delete process.env.JOBS_CACHE_LOG;
      else process.env.JOBS_CACHE_LOG = previous;
    }
  });

  it("with JOBS_CACHE_LOG off, a results read logs no [jobs-cache] line", async () => {
    const test = fixture({ total: 1, rows: [row()], pages: 1 });
    const previous = process.env.JOBS_CACHE_LOG;
    delete process.env.JOBS_CACHE_LOG;
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const quiet = jobsResultsQuerySchema.parse({ q: "visa sponsorship relocation" });
      await test.store.results(quiet);
      expect(cacheRawLines(log)).toEqual([]);
    } finally {
      log.mockRestore();
      if (previous === undefined) delete process.env.JOBS_CACHE_LOG;
      else process.env.JOBS_CACHE_LOG = previous;
    }
  });
});

describe("JOBS-sitemap-latency: bounded sitemap slice read", () => {
  it("reads the total and one joined id/title/lastmod slice in two statements, preserving order and the cap", async () => {
    const replies: object[] = [
      [[{ total: "51778" }], []],
      [[
        { id: 9001, title: "Senior Engineer", lastmod: "2026-12-11 10:00:00" },
        { id: 9002, title: null, lastmod: null },
      ], []],
    ];
    let next = 0;
    const execute = vi.fn(async (_statement: SQL): Promise<object> => {
      const reply = replies[next++];
      if (!reply) throw new Error("Unexpected SQL read");
      return reply;
    });
    const database: JobExplorerDatabase = {
      readSnapshot: read => read({
        execute,
        presentCompanyIds: vi.fn(async () => new Set<number>()),
        presentCompanyIdsAll: vi.fn(async () => new Set<number>()),
      }),
    };
    const store = createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver });
    const sitemapSlice = store.sitemapSlice;
    if (!sitemapSlice) throw new Error("sitemapSlice missing");
    const slice = await sitemapSlice(50_000, 50_000);
    expect(slice).toEqual({
      total: 51_778,
      jobs: [
        { id: 9001, title: "Senior Engineer", lastmod: "2026-12-11" },
        { id: 9002, title: null, lastmod: null },
      ],
    });
    expect(execute).toHaveBeenCalledTimes(2);
    const statements = execute.mock.calls.map(([statement]) => render(statement));
    expect(statements[0]?.sql).toContain("SELECT COUNT(*) AS total");
    expect(statements[1]?.sql).toContain("SELECT j.id AS id, j.title AS title, j.publishedAt AS lastmod");
    expect(statements[1]?.sql).toContain("ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC");
    expect(statements[1]?.sql).toContain("LIMIT ? OFFSET ?");
    expect(statements[1]?.params.slice(-2)).toEqual([50_000, 50_000]);
  });
});
