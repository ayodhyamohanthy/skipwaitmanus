import { MySqlDialect, type MySqlTransactionConfig } from "drizzle-orm/mysql-core";
import { MySql2Session } from "drizzle-orm/mysql2";
import { createPool } from "mysql2/promise";
import { sql, type SQL } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { jobFunctionSchema } from "../shared/jobFunctions";
import { JOBS_RESULTS_MAX_OFFSET, jobsResultsQuerySchema } from "../shared/jobsResults";
import { createGazetteer, gazetteerSchema } from "./gazetteer";
import { createJobPlaceResolver, type JobPlaceResolver } from "./jobPlaces";
import {
  buildJobExplorerQueries, createJobExplorerStore, JobExplorerUnavailableError,
  JOB_EXPLORER_FACET_CACHE_TTL_MS, JOB_EXPLORER_SNAPSHOT_CONFIG, type JobExplorerDatabase, type JobExplorerSnapshot,
} from "./jobExplorerStore";

const connection = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("./db", async importOriginal => ({
  ...await importOriginal<typeof import("./db")>(), getDb: connection.getDb,
}));

const now = new Date("2026-12-02T12:00:00.000Z");
const postedParameters = [
  "day", new Date("2026-12-01T12:00:00.000Z"), now,
  "week", new Date("2026-11-25T12:00:00.000Z"), now,
  "month", new Date("2026-11-02T12:00:00.000Z"), now,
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

function fixture(options: { total?: number; rows?: object[]; facets?: object[][]; present?: number[]; allPresent?: number[]; vocabulary?: object[]; pages?: number } = {}) {
  const replies: object[] = [
    ...(options.vocabulary ? [[options.vocabulary, []]] : []),
    [[{ total: String(options.total ?? 1) }], []],
    ...(options.facets ?? [
      [{ locations: '["London"]', workMode: "hybrid", count: "1200" }],
      [{ slug: "acme", name: "Acme", count: "1250" }],
      [{ value: "hybrid", count: 1300 }],
      [{ value: "7", count: "1400" }], [{ value: jobFunction, count: 1500 }],
      [{ value: "day", count: 1600 }, { value: "week", count: 1700 }, { value: "month", count: 1800 }],
      [{ value: "full_time", count: 1900 }, { value: "contract", count: 1850 }],
      [{ value: "posted", count: 2000 }],
      [{ value: "verified", count: 2100 }],
      [{ value: "Technology", count: 2200 }],
    ]).map(rows => [rows, []]),
    ...Array.from({ length: options.pages ?? 1 }, () => [options.rows ?? [row()], []]),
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
  return { store: createJobExplorerStore({ database: async () => database, now: () => now, places: async () => placeResolver }), execute, presentCompanyIds, presentCompanyIdsAll, readSnapshot };
}

describe("job explorer SQL plan", () => {
  it("uses only open jobs at listed companies and verified sources bound to the same company", () => {
    const plan = buildJobExplorerQueries(query(), now);
    for (const statement of [plan.total, ...Object.values(plan.facets), plan.page]) {
      const { sql, params } = render(statement);
      expect(sql).toContain("FROM catalogJobs j");
      expect(sql).toContain("c.id = j.companyId");
      expect(sql).toContain("s.id = j.sourceId AND s.companyId = j.companyId");
      expect(sql).toContain("j.closedAt IS NULL");
      expect(sql).toContain("s.status = 'verified'");
      expect(sql).toContain("c.status = 'listed'");
      expect(params).toEqual(statement === plan.page ? [50, 0] : statement === plan.facets.posted ? postedParameters : []);
      expect(sql).not.toMatch(/\b(?:INSERT|UPDATE|DELETE|NOW|FOR UPDATE)\b/i);
    }
  });

  it("parameterizes and escapes q across title, stored snippet, company and existing location search", () => {
    const q = "50%_\\' OR 1=1 --";
    const statement = render(buildJobExplorerQueries(query({ q }), now).total);
    expect(statement.sql).not.toContain(q);
    for (const column of ["j.title", "j.snippet", "c.name", "j.locations"]) expect(statement.sql).toContain(`${column} LIKE ?`);
    expect(statement.params).toEqual(Array(4).fill("%50\\%\\_\\\\' OR 1=1 --%"));
  });

  it("makes each of the ten facets disjunctive while preserving q and the other nine filters (JOBS-filters-more)", () => {
    const presentIds = new Set([42]);
    const plan = buildJobExplorerQueries(query({ q: "engineer", location: "London", company: ["stripe", "openai"], workMode: "hybrid", level: 7, function: jobFunction, posted: "week", employmentType: "full_time", postedSalary: "posted", referrer: "verified", industry: "Technology" }), now, sql`j.locations = ${"London"}`, presentIds);
    const qParam = "+(engineer* dev*)";
    for (const key of ["locations", "companies", "workModes", "levels", "functions", "posted", "employmentTypes", "postedSalary", "referrer", "industries"] as const) {
      const statement = render(plan.facets[key]);
      expect(statement.sql).toContain("MATCH(j.title) AGAINST (? IN BOOLEAN MODE)");
      expect(statement.params).toContain(qParam);
      expect(statement.sql).not.toMatch(/\bLIMIT\b/i);
    }
    // Each facet removes only its own filter: the other nine stay in its WHERE clause.
    expect(render(plan.facets.locations).params).not.toContain("London");
    expect(render(plan.facets.companies).params).not.toContain("openai");
    expect(render(plan.facets.workModes).params).not.toContain("hybrid");
    expect(render(plan.facets.levels).params).not.toContain(7);
    expect(render(plan.facets.functions).params).not.toContain(jobFunction);
    expect(render(plan.facets.posted).sql.match(/j\.publishedAt >= \?/g)).toHaveLength(3);
    expect(render(plan.facets.employmentTypes).params).not.toContain("full_time");
    expect(render(plan.facets.industries).params).not.toContain("Technology");
    // Literal conditions (posted salary, presence) appear once in their own facet: own filter removed, count added.
    expect(render(plan.facets.postedSalary).sql.match(/salaryMin IS NOT NULL/g)).toHaveLength(1);
    expect(render(plan.facets.referrer).sql.match(/c\.id IN \(/g)).toHaveLength(1);
    expect(render(plan.total).params).toEqual([qParam, "London", "stripe", "openai", "hybrid", 7, jobFunction, new Date("2026-11-25T12:00:00.000Z"), now, "full_time", 42, "Technology"]);
  });

  it("filters employment type, posted salary, the presence verdict and directory industry (JOBS-filters-more)", () => {
    const presentIds = new Set([11, 22]);
    const total = render(buildJobExplorerQueries(query({ employmentType: "contract", postedSalary: "posted", referrer: "verified", industry: "Technology" }), now, undefined, presentIds).total);
    expect(total.sql).toContain("j.employmentType = ?");
    expect(total.sql).toContain("(j.salaryMin IS NOT NULL OR j.salaryMax IS NOT NULL)");
    expect(total.sql).toContain("c.id IN (?, ?)");
    expect(total.sql).toContain("c.industry = ?");
    expect(total.params).toEqual(["contract", 11, 22, "Technology"]);

    // No present company means the verified-referrer filter matches nothing, never every job.
    const none = render(buildJobExplorerQueries(query({ referrer: "verified" }), now).total);
    expect(none.sql).toContain("FALSE");
    expect(none.params).toEqual([]);
  });

  it("counts only stated employment types and non-empty industries, with posted-salary and presence counts (JOBS-filters-more)", () => {
    const plan = buildJobExplorerQueries(query(), now, undefined, new Set([42]));
    expect(render(plan.facets.employmentTypes).sql).toContain("j.employmentType IS NOT NULL AND j.employmentType <> 'unknown'");
    expect(render(plan.facets.industries).sql).toContain("c.industry <> ''");
    expect(render(plan.facets.industries).sql).toContain("GROUP BY c.industry ORDER BY count DESC, c.industry ASC");
    expect(render(plan.facets.postedSalary).sql).toContain("'posted' AS value");
    expect(render(plan.facets.referrer).sql).toContain("'verified' AS value");
    expect(render(plan.facets.referrer).params).toContain(42);
  });

  it("orders relevant sort by exact title, title prefix, phrase, word-group match, then newest (JOBS-filters-company-sort, D-503)", () => {
    const newestPlan = render(buildJobExplorerQueries(query({ q: "frontend developer", sort: "newest" }), now).page);
    expect(newestPlan.sql).toContain("ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");

    const relevantWithQuery = render(buildJobExplorerQueries(query({ q: "frontend developer", sort: "relevant" }), now).page);
    expect(relevantWithQuery.sql).toContain("ORDER BY (LOWER(j.title) = ?) DESC, (j.title LIKE ?) DESC, (j.title LIKE ?) DESC");
    expect(relevantWithQuery.sql).toContain("j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
    expect(relevantWithQuery.params).toContain("frontend developer");
    expect(relevantWithQuery.params).toContain("frontend developer%");
    expect(relevantWithQuery.params).toContain("%frontend developer%");

    const relevantBlankQuery = render(buildJobExplorerQueries(query({ q: "", sort: "relevant" }), now).page);
    expect(relevantBlankQuery.sql).toContain("ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
  });

  it("JOBS-search-scale (section 4.4): indexed title queries use FULLTEXT MATCH AGAINST in boolean mode, phrase matches first", () => {
    const fe = render(buildJobExplorerQueries(query({ q: "frontend developer" }), now).total);
    expect(fe.sql).toContain("MATCH(j.title) AGAINST (? IN BOOLEAN MODE)");
    expect(fe.params).toEqual(['+(frontend* "front end") +(engineer* dev*)']);
    expect(fe.params).not.toContain("%frontend%");

    const relevant = render(buildJobExplorerQueries(query({ q: "frontend developer", sort: "relevant" }), now).page);
    expect(relevant.sql).toContain("MATCH(j.title) AGAINST (? IN BOOLEAN MODE) DESC, MATCH(j.title) AGAINST (? IN BOOLEAN MODE) DESC");
    expect(relevant.params).toContain('"frontend developer"');
  });

  it("P0-title-search (D-500): short-word and stopword queries keep the bounded AND-of-OR title LIKE reading as the fallback", () => {
    const shortWord = render(buildJobExplorerQueries(query({ q: "sr frontend developer" }), now).total);
    expect(shortWord.sql).not.toContain("MATCH(j.title)");
    expect(shortWord.sql).toContain("AND");
    expect(shortWord.params).toContain("%frontend%");
    expect(shortWord.params).toContain("%front-end%");
    expect(shortWord.params).toContain("%engineer%");
    expect(shortWord.params).toContain("%developer%");

    const sde = render(buildJobExplorerQueries(query({ q: "sde 2" }), now).total);
    expect(sde.params).toContain("%software engineer%");
    expect(sde.params).toContain("%software development engineer%");
    expect(sde.params).toContain("%ii%");

    const srPm = render(buildJobExplorerQueries(query({ q: "sr product manager" }), now).total);
    expect(srPm.params).toContain("%senior%");
    expect(srPm.params).toContain("%pm%");

    const stopword = render(buildJobExplorerQueries(query({ q: "manager with people" }), now).total);
    expect(stopword.sql).not.toContain("MATCH(j.title)");
    expect(stopword.params).toContain("%manager%");
    expect(stopword.params).toContain("%people%");
  });


  it.each([["day", "2026-12-01"], ["week", "2026-11-25"], ["month", "2026-11-02"]])("uses app-clock rolling %s dates, excluding null and future dates", (posted, day) => {
    const plan = buildJobExplorerQueries(query({ posted }), now);
    const total = render(plan.total);
    expect(total.sql).toContain("j.publishedAt IS NOT NULL");
    expect(total.sql).toContain("j.publishedAt >= ? AND j.publishedAt <= ?");
    expect(total.params).toEqual([new Date(`${day}T12:00:00.000Z`), now]);
    expect(render(plan.facets.posted).params).toEqual(postedParameters);
  });

  it("aggregates the full catalog before a bounded 50-job page with stable null-last sorting", () => {
    const plan = buildJobExplorerQueries(query({ offset: 350 }), now);
    for (const statement of [plan.total, ...Object.values(plan.facets)]) expect(render(statement).sql).not.toMatch(/\bLIMIT\b/i);
    expect(render(plan.page).sql).toContain("ORDER BY j.publishedAt IS NULL ASC, j.publishedAt DESC, j.id DESC LIMIT ? OFFSET ?");
    expect(render(plan.page).params).toEqual([50, 350]);
    expect(render(plan.page).sql).not.toMatch(/SELECT\s+(?:j\.)?\*/i);
  });
});

describe("job explorer store", () => {
  it("parses full totals/facets, deduplicates locations, strips internal IDs and loads page-only presence", async () => {
    const test = fixture({ total: 1234, rows: [row(), { ...row(2), publishedAt: null }], present: [42] });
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
    expect(test.execute).toHaveBeenCalledTimes(12);
    expect(test.presentCompanyIds).toHaveBeenCalledExactlyOnceWith([42]);
    expect(test.presentCompanyIdsAll).toHaveBeenCalledTimes(1);
  });

  it("maps unstated employment type and salary to null instead of inventing values (JOBS-filters-more)", async () => {
    const result = await fixture({ rows: [{ ...row(), employmentType: "unknown", salaryMin: null, salaryMax: null, salaryCurrency: null, salaryPeriod: null }] }).store.results(query());
    expect(result.jobs[0]?.employmentType).toBeNull();
    expect(result.jobs[0]?.postedSalary).toBeNull();
    const oneSided = await fixture({ rows: [{ ...row(), salaryMax: null, salaryPeriod: null }] }).store.results(query());
    expect(oneSided.jobs[0]?.postedSalary).toEqual({ min: 100000, max: null, currency: "USD", period: null });
  });

  it("FIRSTVISIT-location-facets: reads each distinct location list once and offers one option per place", () => {
    const statement = render(buildJobExplorerQueries(query(), now).facets.locations).sql;
    expect(statement).toContain("ANY_VALUE(j.locations) AS locations");
    expect(statement).toContain("GROUP BY SHA2(j.locations, 256), j.workMode");
    expect(statement).not.toContain("JSON_TABLE");
  });

  it("FIRSTVISIT-location-facets: groups spellings of one place, counts each job once and drops placeholders", async () => {
    const test = fixture({ facets: [[
      { locations: '["Dublin, IE"]', workMode: "onsite", count: 3 },
      { locations: '["Dublin, Ireland","LOCATION"]', workMode: "hybrid", count: "2" },
      { locations: '["LOCATION"]', workMode: "onsite", count: 4 },
      { locations: '["Bengaluru","Bangalore, India"]', workMode: "remote", count: 5 },
    ], [], [], [], [], [], [], [], [], []] });
    const { locations } = (await test.store.results(query())).facets;
    expect(Object.keys(locations).some(label => /location/i.test(label))).toBe(false);
    const dublin = Object.entries(locations).filter(([label]) => label.startsWith("Dublin"));
    expect(dublin).toHaveLength(1);
    expect(dublin[0]?.[1]).toBe(5);
    expect(Object.entries(locations).filter(([label]) => label.startsWith("Bengaluru"))).toEqual([["Bengaluru, Karnataka, India", 5]]);
    expect(locations.India).toBeUndefined();
  });

  it("uses none when no joined verified referrer exists and permits a genuine empty catalog", async () => {
    expect((await fixture().store.results(query())).jobs[0]?.referrerPresence).toBe("none");
    const empty = fixture({ total: 0, rows: [], facets: [[], [], [], [], [], [], [], [], [], []] });
    expect(await empty.store.results(query())).toEqual({ jobs: [], total: 0, facets: { locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {}, employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {} }, nextOffset: null });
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
    expect(statements[1]?.params).toEqual(["hybrid", '["Bengaluru"]']);
    expect(statements.at(-1)?.params).toEqual(["hybrid", '["Bengaluru"]', 50, 0]);
    expect(test.readSnapshot).toHaveBeenCalledTimes(1);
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
    { facets: [[{ locations: '["London"]', workMode: "hybrid", count: "NaN" }], [], [], [], [], [], [], [], [], []] },
    { facets: [[{ locations: "broken-json", workMode: "hybrid", count: 1 }], [], [], [], [], [], [], [], [], []] },
    { facets: [[{ value: "London", count: 1 }], [], [], [], [], [], [], [], [], []] },
    { facets: [[], [{ slug: "acme", name: "Acme", count: "NaN" }], [], [], [], [], [], [], [], []] },
    { facets: [[], [], [{ value: "flying", count: 1 }], [], [], [], [], [], [], []] },
    { facets: [[], [], [], [], [], [], [{ value: "unknown", count: 1 }], [], [], []] },
    { facets: [[], [], [], [], [], [], [], [{ value: "other", count: 1 }], [], []] },
    { facets: [[], [], [], [], [], [], [], [], [{ value: "present", count: 1 }], []] },
    { facets: [[], [], [], [], [], [], [], [], [], [{ value: "", count: 1 }]] },
  ])("rejects malformed or unsafe persisted output rather than hiding it as zero jobs", async options => {
    await expect(fixture(options).store.results(query())).rejects.toThrow();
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

  it("passes the snapshot configuration to the existing DB connection and executes all twelve reads there", async () => {
    const empty = fixture({ total: 0, rows: [], facets: [[], [], [], [], [], [], [], [], [], []] });
    const transaction = vi.fn(async <T>(read: (tx: object) => Promise<T>) => read({
      execute: empty.execute,
      // presentCompanyIdsAll runs a read-only Drizzle select in the same snapshot; empty domains short-circuit it.
      select: () => ({ from: async () => [] }),
    }));
    connection.getDb.mockResolvedValue({ transaction });
    await expect(createJobExplorerStore({ now: () => now, places: async () => placeResolver }).results(query())).resolves.toMatchObject({ total: 0, jobs: [] });
    expect(transaction).toHaveBeenCalledExactlyOnceWith(expect.any(Function), JOB_EXPLORER_SNAPSHOT_CONFIG);
    expect(empty.execute).toHaveBeenCalledTimes(12);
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
    const aggregates = [
      [[{ total: "321" }], []],
      [[{ locations: '["London"]', workMode: "hybrid", count: "120" }], []],
      [[{ slug: "acme", name: "Acme", count: "125" }], []],
      [[{ value: "hybrid", count: 130 }], []],
      [[{ value: "7", count: "140" }], []],
      [[{ value: jobFunction, count: 150 }], []],
      [[{ value: "day", count: 160 }, { value: "week", count: 170 }, { value: "month", count: 180 }], []],
      [[{ value: "full_time", count: 190 }], []],
      [[{ value: "posted", count: 200 }], []],
      [[{ value: "verified", count: 210 }], []],
      [[{ value: "Technology", count: 220 }], []],
    ];
    const replies = [...aggregates, pageReply, pageReply, ...aggregates, pageReply, ...aggregates, pageReply];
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
    expect(execute).toHaveBeenCalledTimes(12);
    expect(first.total).toBe(321);

    // Same normalized query at another sort/offset: aggregates come from cache, the page is read fresh.
    const second = await store.results(query({ q: "engineer", sort: "relevant", offset: 50 }));
    expect(execute).toHaveBeenCalledTimes(13);
    expect(second.total).toBe(first.total);
    expect(second.facets).toEqual(first.facets);
    expect(render(execute.mock.calls[12]![0] as SQL).sql).toContain("LIMIT ? OFFSET ?");

    // A new filter (employment type) is a different normalized query: its aggregates are read again.
    const filtered = await store.results(query({ q: "engineer", employmentType: "full_time" }));
    expect(filtered.total).toBe(321);
    expect(execute).toHaveBeenCalledTimes(25);

    // After 60 s the same query reads the aggregates again.
    clock.at += JOB_EXPLORER_FACET_CACHE_TTL_MS;
    const refreshed = await store.results(query({ q: "engineer" }));
    expect(execute).toHaveBeenCalledTimes(37);
    expect(refreshed.total).toBe(321);
  });

  it("keeps the cached presence set for a referrer-filtered page so total, facets and page agree", async () => {
    const test = fixture({ total: 1, rows: [row()], allPresent: [42], pages: 2 });
    const filtered = query({ referrer: "verified" });
    const first = await test.store.results(filtered);
    expect(first.total).toBe(1);
    expect(test.presentCompanyIdsAll).toHaveBeenCalledTimes(1);
    expect(test.execute).toHaveBeenCalledTimes(12);
    const firstPage = render(test.execute.mock.calls[11]![0] as SQL);
    expect(firstPage.params).toEqual([42, 50, 0]);
    const second = await test.store.results(filtered);
    expect(second.total).toBe(1);
    expect(test.presentCompanyIdsAll).toHaveBeenCalledTimes(1);
    expect(test.execute).toHaveBeenCalledTimes(13);
    expect(render(test.execute.mock.calls[12]![0] as SQL).params).toEqual([42, 50, 0]);
  });
});
