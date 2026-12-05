// SEARCH-jobs-results-release: the real MySQL driver must open the read-only snapshot,
// and totals, facets and rows must stay on it even if another connection writes.
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { test, expect } from "playwright/test";
import { catalogJobs, companies, companyJobSources } from "../drizzle/schema";
import { jobsResultsQuerySchema, jobsResultsResponseSchema } from "../shared/jobsResults";
import { createJobExplorerStore, JOB_EXPLORER_SNAPSHOT_CONFIG } from "../server/jobExplorerStore";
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
    expect(page.facets.locations).toEqual({ Bengaluru: 28, Remote: 28, London: 27 });
    expect(page.jobs.every(job => job.referrerPresence === "none")).toBe(true);
    const last = await request.get(`/api/jobs/results?q=${q}&offset=50`);
    expect(last.status()).toBe(200);
    const lastPage = jobsResultsResponseSchema.parse(await last.json());
    expect(lastPage.jobs).toHaveLength(5);
    expect(lastPage.jobs.at(-1)?.publishedAt).toBeNull();
    expect(lastPage.nextOffset).toBeNull();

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
  } finally {
    if (companyIds.length) {
      await fx.delete(catalogJobs).where(inArray(catalogJobs.companyId, companyIds));
      await fx.delete(companyJobSources).where(inArray(companyJobSources.companyId, companyIds));
      for (const id of companyIds) await fx.delete(companies).where(eq(companies.id, id));
    }
  }
});
