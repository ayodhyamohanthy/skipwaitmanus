import express from "express";
import request from "supertest";
import { Response as FetchResponse } from "undici";
import { describe, expect, it, vi } from "vitest";
import { companyJobsResponseSchema } from "../../shared/jobCatalog";
import { registerJobCatalogRoutes, type JobCatalogStore, type StoredCatalogJob } from "../jobCatalogRoutes";
import { syncOneSource, type CatalogSourceRow, type CatalogSyncStore } from "./sync";

vi.mock("../sentry", () => ({ captureServerError: vi.fn() }));

// Exercise the writer and the real public filter together, not a UI label patch.
describe("canonical location sync and company filtering (Refs #1996)", () => {
  it("refreshes old aliases and returns every Chicago job once under one facet", async () => {
    const now = new Date("2026-12-04T10:00:00Z");
    const source: CatalogSourceRow = { id: 5, companyId: 10, provider: "greenhouse", boardToken: "example", status: "verified" };
    const labels = [
      "Chicago", "Chicago, IL", "CHI", "US-Chicago", "Chicago, Illinois", "US-CHI", "Chi", "US- Chicago",
      "Chicago / CHI / New York City", "Chicago, IL, Seattle, WA", "London, UK",
    ];
    const rows = new Map<string, StoredCatalogJob>();
    let fetchedAt: Date | null = null;
    const syncStore: CatalogSyncStore = {
      loadSources: async () => [source],
      applyFetch: async (_expected, publication, at) => {
        if (publication.notModified) return { applied: true, closed: 0, count: rows.size };
        const { jobs } = publication;
        for (const job of jobs) rows.set(job.externalId, { ...job, id: Number(job.externalId), closedAt: null });
        const seen = new Set(jobs.map(job => job.externalId));
        let closed = 0;
        for (const row of rows.values()) {
          if (!seen.has(row.externalId) && !row.closedAt) {
            row.closedAt = at.toISOString();
            closed += 1;
          }
        }
        fetchedAt = at;
        return { applied: true, closed, count: jobs.length };
      },
      markFetchFailed: vi.fn(),
    };
    const store: JobCatalogStore = {
      findCompanyBySlug: async slug => slug === "example" ? { id: 10, slug } : null,
      getSourceForCompany: async () => ({
        ...source, evidenceUrl: "https://example.com/careers", lastFetchedAt: fetchedAt,
      }),
      listCatalogJobs: async () => [...rows.values()],
      createJobSource: vi.fn(),
      deleteJobSource: vi.fn(async () => ({ deleted: false, jobs: 0 })),
      markSourceVerified: vi.fn(async () => null),
      findSourceById: vi.fn(async () => null),
    };
    const app = express();
    registerJobCatalogRoutes(app, { enabled: true, store, resolveIdentity: async () => null, maybeRefresh: vi.fn(), now: () => now });
    const fetchBoard = async () => new FetchResponse(JSON.stringify({ jobs: labels.map((name, index) => ({
      id: index + 1, title: `Engineer ${index + 1}`, absolute_url: `https://example.com/jobs/${index + 1}`,
      location: { name },
    })) }), { status: 200 });

    await syncOneSource(source, syncStore, now, fetchBoard);
    // Simulate an existing row written by the old parser; the next regular
    // refresh must replace it, without a migration or direct database patch.
    const old = rows.get("3");
    if (!old) throw new Error("Missing fixture job");
    old.locations = ["CHI"];
    await syncOneSource(source, syncStore, now, fetchBoard);

    const all = await request(app).get("/api/companies/example/jobs");
    expect(all.status).toBe(200);
    const catalog = companyJobsResponseSchema.parse(all.body);
    // One option per place, labelled as the location box labels it (FIRSTVISIT-location-facets).
    expect(catalog.facets.locations).toEqual({
      "Chicago, Illinois, United States": 10, "New York, United States": 1,
      "Seattle, Washington, United States": 1, "London, England, United Kingdom": 1,
    });
    expect(catalog.syncedAt).toBe(now.toISOString());

    const filtered = await request(app).get("/api/companies/example/jobs").query({ location: "Chicago" });
    expect(filtered.status).toBe(200);
    const result = companyJobsResponseSchema.parse(filtered.body);
    expect(result.jobs.map(job => job.externalId).sort()).toEqual(["1", "10", "2", "3", "4", "5", "6", "7", "8", "9"]);
    expect(result.jobs.find(job => job.externalId === "2")?.rawLocation).toBe("Chicago, IL");
    expect(result.jobs.find(job => job.externalId === "9")?.locations).toEqual(["Chicago", "New York"]);
    const chosen = await request(app).get("/api/companies/example/jobs").query({ location: "Chicago, Illinois, United States" });
    expect(companyJobsResponseSchema.parse(chosen.body).jobs).toHaveLength(10);
    expect(syncStore.markFetchFailed).not.toHaveBeenCalled();
  });
});
