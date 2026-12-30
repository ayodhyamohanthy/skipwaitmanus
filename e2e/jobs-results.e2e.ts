// SEARCH-jobs-results-release: the real MySQL driver must open the read-only snapshot,
// and totals, facets and rows must stay on it even if another connection writes.
import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { test, expect } from "playwright/test";
import { catalogJobs, companies, companyJobSources } from "../drizzle/schema";
import { jobsResultsQuerySchema, jobsResultsResponseSchema } from "../shared/jobsResults";
import { searchResponseSchema } from "../shared/search";
import { buildCombinedAggregateQuery, buildJobExplorerQueries, createJobExplorerStore, JOB_EXPLORER_SNAPSHOT_CONFIG, readCombinedAggregates, type JobExplorerSnapshot } from "../server/jobExplorerStore";
import * as db from "../server/db";

const target = new URL(process.env.E2E_DATABASE_URL || "mysql://root:e2e@127.0.0.1:3306/skipwait");
if (!["127.0.0.1", "localhost"].includes(target.hostname) || target.pathname !== "/skipwait") {
  throw new Error("Jobs results QA requires the local e2e database");
}
process.env.DATABASE_URL = target.href;

test("real catalog results paginate and keep one read-only snapshot across concurrent writes", async ({ request }) => {
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const q = `snapshot-${suffix}`;
  const companyIds: number[] = [];
  const sourceIds: number[] = [];
  try {
    for (const index of [0, 1]) {
      const [company] = await fx.insert(companies).values({
        slug: `${q}-${index}`, name: `Fictional Snapshot Works ${index}`, initials: "SW", industry: "Technology",
        location: "Remote", functions: '["Engineering"]', blurb: "Fictional local catalog fixture.", status: "listed",
      }).$returningId();
      if (!company) throw new Error("Missing fixture company");
      companyIds.push(company.id);
      const [source] = await fx.insert(companyJobSources).values({
        companyId: company.id, provider: "greenhouse", boardToken: `${q}-${index}`,
        evidenceUrl: `https://snapshot-${index}.example/careers`, status: "verified", verifiedAt: new Date(),
      }).$returningId();
      if (!source) throw new Error("Missing fixture source");
      sourceIds.push(source.id);
    }
    const jobs = Array.from({ length: 55 }, (_, index) => {
      const companyId = companyIds[index % 2];
      const sourceId = sourceIds[index % 2];
      if (!companyId || !sourceId) throw new Error("Missing catalog fixture owner");
      return {
        companyId, sourceId, externalId: `${q}-${index}`, title: `${q} Software Engineer ${index}`,
        rawLocation: index % 2 ? "London" : "Bengaluru", locations: JSON.stringify(index % 2 ? ["London"] : ["Bengaluru", "Remote"]),
        workMode: "remote" as const, department: index % 3 ? "Platform" : null, jobFunction: "Engineering", level: 6,
        applyUrl: `https://snapshot.example/jobs/${q}-${index}`, snippet: index % 3 ? "Build reliable services." : "",
        publishedAt: index === 0 ? null : new Date("2026-12-01T00:00:00.000Z"),
        employmentType: index % 3 === 0 ? "full_time" as const : index % 3 === 1 ? "contract" as const : null,
        salaryMin: index % 2 ? 100000 : null, salaryMax: index % 2 ? 150000 : null,
        salaryCurrency: index % 2 ? "USD" : null, salaryPeriod: index % 2 ? "year" as const : null,
      };
    });
    const inserted = await fx.insert(catalogJobs).values(jobs).$returningId();
    const first = await request.get(`/api/jobs/results?q=${q}`);
    expect(first.status()).toBe(200);
    const page = jobsResultsResponseSchema.parse(await first.json());
    expect(page.total).toBe(55);
    expect(page.jobs).toHaveLength(50);
    expect(page.nextOffset).toBe(50);
    expect(page.facets.workModes).toEqual({ remote: 55 });
    // JOBS-filters-more: employment type, posted salary, presence and industry counts and filters on real MySQL.
    expect(page.facets.employmentTypes).toEqual({ full_time: 19, contract: 18 });
    expect(page.facets.postedSalary).toEqual({ posted: 27 });
    expect(page.facets.referrer).toEqual({ verified: 0 });
    expect(page.facets.industries).toEqual({ Technology: 55 });
    expect(page.jobs.some(job => job.postedSalary !== null)).toBe(true);
    const contracts = jobsResultsResponseSchema.parse(await (await request.get("/api/jobs/results", { params: { q, employmentType: "contract" } })).json());
    expect(contracts.total).toBe(18);
    expect(contracts.jobs.every(job => job.employmentType === "contract")).toBe(true);
    expect(contracts.facets.employmentTypes).toEqual({ full_time: 19, contract: 18 });
    const paid = jobsResultsResponseSchema.parse(await (await request.get("/api/jobs/results", { params: { q, postedSalary: "posted", industry: "Technology" } })).json());
    expect(paid.total).toBe(27);
    expect(paid.jobs.every(job => job.postedSalary?.currency === "USD" && job.postedSalary.period === "year")).toBe(true);
    expect(paid.facets.postedSalary).toEqual({ posted: 27 });
    const verified = jobsResultsResponseSchema.parse(await (await request.get("/api/jobs/results", { params: { q, referrer: "verified" } })).json());
    expect(verified.total).toBe(0);
    expect(verified.facets.referrer).toEqual({ verified: 0 });
    // One option per place, counted as choosing it filters: every one of these jobs is remote (FIRSTVISIT-location-facets).
    expect(page.facets.locations).toEqual({ "Bengaluru, Karnataka, India": 28, Remote: 55, London: 27 });
    expect(page.jobs.every(job => job.referrerPresence === "none")).toBe(true);
    const last = await request.get(`/api/jobs/results?q=${q}&offset=50`);
    expect(last.status()).toBe(200);
    const lastPage = jobsResultsResponseSchema.parse(await last.json());
    expect(lastPage.jobs).toHaveLength(5);
    expect(lastPage.jobs.at(-1)?.publishedAt).toBeNull();
    expect(lastPage.nextOffset).toBeNull();

    for (const location of ["India", "Karnataka", "Bangalore", "Remote in India"]) {
      const scoped = await request.get("/api/jobs/results", { params: { q, location } });
      expect(scoped.status()).toBe(200);
      const result = jobsResultsResponseSchema.parse(await scoped.json());
      expect(result.total).toBe(28);
      expect(result.jobs.every(job => job.locations.includes("Bengaluru"))).toBe(true);
      expect(result.facets.workModes).toEqual({ remote: 28 });
      // The location facet removes only its own filter, across the complete catalog.
      expect(result.facets.locations).toEqual({ "Bengaluru, Karnataka, India": 28, Remote: 55, London: 27 });
    }
    const remote = await request.get("/api/jobs/results", { params: { q, location: "Remote" } });
    expect(jobsResultsResponseSchema.parse(await remote.json()).total).toBe(55);
    const absent = await request.get("/api/jobs/results", { params: { q, location: "Orbit Station" } });
    const missing = jobsResultsResponseSchema.parse(await absent.json());
    expect(missing.total).toBe(0);
    expect(missing.jobs).toEqual([]);
    expect(missing.facets.locations).toEqual({ "Bengaluru, Karnataka, India": 28, Remote: 55, London: 27 });

    let firstRead = true;
    const snapshot = createJobExplorerStore({ database: async () => ({
      readSnapshot: read => fx.transaction(async tx => read({
        execute: async statement => {
          const rows = await tx.execute(statement);
          if (firstRead) {
            firstRead = false;
            await fx.update(catalogJobs).set({ workMode: "onsite" }).where(inArray(catalogJobs.companyId, companyIds));
          }
          return rows;
        },
        presentCompanyIds: async () => new Set<number>(),
        presentCompanyIdsAll: async () => new Set<number>(),
      }), JOB_EXPLORER_SNAPSHOT_CONFIG),
    }) });
    const consistent = await snapshot.results(jobsResultsQuerySchema.parse({ q, workMode: "remote" }));
    expect(consistent.total).toBe(55);
    expect(consistent.jobs).toHaveLength(50);
    expect(consistent.facets.workModes).toEqual({ remote: 55 });
    expect(consistent.jobs.every(job => job.workMode === "remote")).toBe(true);
    const refreshed = await createJobExplorerStore().results(jobsResultsQuerySchema.parse({ q, workMode: "remote" }));
    expect(refreshed.total).toBe(0);
    expect(refreshed.jobs).toEqual([]);
    expect(refreshed.facets.workModes).toEqual({ onsite: 55 });
    expect(inserted).toHaveLength(55);

    // A city's ancestor must be matched before the universal search's candidate cap.
    const owner = companyIds[0];
    const source = sourceIds[0];
    if (!owner || !source) throw new Error("Missing catalog fixture owner");
    const hierarchyQuery = `hierarchy-${suffix}`;
    await fx.insert(catalogJobs).values(Array.from({ length: 205 }, (_, index) => ({
      companyId: owner, sourceId: source, externalId: `${hierarchyQuery}-${index}`, title: `${hierarchyQuery} Engineer`,
      rawLocation: index === 204 ? "Bengaluru" : "London", locations: JSON.stringify([index === 204 ? "Bengaluru" : "London"]),
      workMode: "onsite" as const, department: null, jobFunction: "Engineering", level: 6,
      applyUrl: `https://snapshot.example/jobs/${hierarchyQuery}-${index}`, snippet: "Local hierarchy fixture.", publishedAt: null,
    })));
    const universal = await request.get("/api/search", { params: { q: hierarchyQuery, loc: "Karnataka", locationDetails: "1" } });
    expect(universal.status()).toBe(200);
    const result = searchResponseSchema.parse(await universal.json());
    expect(result.jobs[0]?.locations).toEqual(["Bengaluru"]);
    expect(result.jobs[0]?.locationMatch).toBe(true);
    expect(result.jobs.filter(job => job.locationMatch)).toHaveLength(1);
    expect(result.jobs).toHaveLength(20);
  } finally {
    if (companyIds.length) {
      await fx.delete(catalogJobs).where(inArray(catalogJobs.companyId, companyIds));
      await fx.delete(companyJobSources).where(inArray(companyJobSources.companyId, companyIds));
      for (const id of companyIds) await fx.delete(companies).where(eq(companies.id, id));
    }
  }
});

// JOBS-results-round-trips (30 Dec 2026): five aggregate statements become one. A mocked database cannot
// prove that, because the mock returns whatever the test scripted - so this runs both builders against the
// same seeded MySQL and compares the results. Row counts, values and ordering, not a rendering.
test("the combined aggregate statement answers exactly what the five separate ones answer", async () => {
  const fx = await db.getDb();
  if (!fx) throw new Error("Local e2e MySQL is unavailable");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
  const q = `combined-${suffix}`;
  const companyIds: number[] = [];
  const sourceIds: number[] = [];
  const norm = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(norm);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, norm(item)]));
    }
    // COUNT() arrives as a number or as a numeric string depending on the driver's big-number setting.
    if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
    return value;
  };
  const rowsOf = (result: unknown): Record<string, unknown>[] => {
    const first = Array.isArray(result) ? result[0] : undefined;
    return Array.isArray(first) ? first as Record<string, unknown>[] : [];
  };
  try {
    // Three companies with a tie and a near-tie, so the company ordering is decided by the tiebreak
    // (count DESC, name ASC) rather than by insertion order: Alpha 3, Beta 2, Gamma 2.
    const plan: Array<{ name: string; jobs: number; industry: string }> = [
      { name: "Alpha", jobs: 3, industry: "Technology" },
      { name: "Beta", jobs: 2, industry: "Finance" },
      { name: "Gamma", jobs: 2, industry: "Finance" },
    ];
    let jobIndex = 0;
    for (const [index, entry] of plan.entries()) {
      const [company] = await fx.insert(companies).values({
        slug: `${q}-${index}`, name: `${entry.name} Combined Works ${suffix}`, initials: "CW", industry: entry.industry,
        location: "Remote", functions: '["Engineering"]', blurb: "Fictional local catalog fixture.", status: "listed",
      }).$returningId();
      if (!company) throw new Error("Missing fixture company");
      companyIds.push(company.id);
      const [source] = await fx.insert(companyJobSources).values({
        companyId: company.id, provider: "greenhouse", boardToken: `${q}-${index}`,
        evidenceUrl: `https://combined-${index}.example/careers`, status: "verified", verifiedAt: new Date(),
      }).$returningId();
      if (!source) throw new Error("Missing fixture source");
      sourceIds.push(source.id);
      const jobs = Array.from({ length: entry.jobs }, () => {
        const bengaluru = jobIndex % 3 !== 2;
        const current = jobIndex++;
        return {
          companyId: company.id, sourceId: source.id, externalId: `${q}-${current}`, title: `${q} Software Engineer ${current}`,
          rawLocation: bengaluru ? "Bengaluru" : "London", locations: JSON.stringify(bengaluru ? ["Bengaluru"] : ["London"]),
          workMode: (current % 2 ? "hybrid" : "remote") as "hybrid" | "remote", department: null, jobFunction: "Engineering", level: 6,
          applyUrl: `https://combined.example/jobs/${q}-${current}`, snippet: "Combined aggregate fixture.",
          publishedAt: new Date("2026-12-01T00:00:00.000Z"),
          employmentType: current % 2 ? "contract" as const : "full_time" as const,
          salaryMin: current % 2 ? 100000 : null, salaryMax: current % 2 ? 150000 : null,
          salaryCurrency: current % 2 ? "USD" : null, salaryPeriod: current % 2 ? "year" as const : null,
        };
      });
      await fx.insert(catalogJobs).values(jobs);
    }
    const now = new Date("2026-12-30T00:00:00.000Z");
    const bengaluruOnly = sql`j.locations LIKE '%Bengaluru%'`;
    const shapes: Array<{ name: string; query: Parameters<typeof buildJobExplorerQueries>[0]; locationFilter?: ReturnType<typeof sql> }> = [
      { name: "plain", query: jobsResultsQuerySchema.parse({ q }) },
      { name: "location", query: jobsResultsQuerySchema.parse({ q, location: "Bengaluru" }), locationFilter: bengaluruOnly },
      { name: "company-word", query: jobsResultsQuerySchema.parse({ q: `Combined Works ${suffix}` }) },
      { name: "correction-path", query: jobsResultsQuerySchema.parse({ q: `${q.slice(0, -1)}x` }) },
      { name: "empty", query: jobsResultsQuerySchema.parse({ q: `nothing-matches-${suffix}` }) },
    ];
    for (const shape of shapes) {
      const separatePlan = buildJobExplorerQueries(shape.query, now, shape.locationFilter);
      const separateStarted = performance.now();
      const separate = {
        summary: rowsOf(await fx.execute(separatePlan.summary)),
        locations: rowsOf(await fx.execute(separatePlan.locations)),
        companies: rowsOf(await fx.execute(separatePlan.companies)),
        industries: rowsOf(await fx.execute(separatePlan.industries)),
        facetUnion: rowsOf(await fx.execute(separatePlan.facetUnion)),
      };
      const separateMs = performance.now() - separateStarted;
      const combinedStarted = performance.now();
      const combined = await readCombinedAggregates(
        { execute: statement => fx.execute(statement) } as unknown as JobExplorerSnapshot,
        buildCombinedAggregateQuery(shape.query, now, shape.locationFilter),
      );
      const combinedMs = performance.now() - combinedStarted;
      const combinedRows = (result: object) => rowsOf(result as unknown);
      // A truncated facet list has to fail even when every surviving row matches, so the lengths are
      // asserted separately from the values.
      for (const key of ["summary", "locations", "companies", "industries", "facetUnion"] as const) {
        const left = key === "facetUnion"
          ? [...separate[key]].sort((a, b) => `${a.facet}|${a.a}`.localeCompare(`${b.facet}|${b.a}`))
          : [...separate[key]];
        const right = key === "facetUnion"
          ? [...combinedRows(combined[key])].sort((a, b) => `${a.facet}|${a.a}`.localeCompare(`${b.facet}|${b.a}`))
          : combinedRows(combined[key]);
        expect(right.length, `${shape.name} ${key}: row count`).toBe(left.length);
        expect(norm(right), `${shape.name} ${key}: values and order`).toEqual(norm(left));
      }
      // Reported, not asserted: a combined statement that saves a hop and costs more than the hop is a loss.
      console.log(`combined-aggregates ${shape.name}: five statements ${separateMs.toFixed(1)}ms, one statement ${combinedMs.toFixed(1)}ms`);
    }
  } finally {
    if (companyIds.length) {
      await fx.delete(catalogJobs).where(inArray(catalogJobs.companyId, companyIds));
      await fx.delete(companyJobSources).where(inArray(companyJobSources.companyId, companyIds));
      for (const id of companyIds) await fx.delete(companies).where(eq(companies.id, id));
    }
  }
});
