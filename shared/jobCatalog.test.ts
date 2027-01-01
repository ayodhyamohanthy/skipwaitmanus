import { describe, expect, it } from "vitest";
import {
  JOB_CATALOG_ENABLED,
  JOB_CATALOG_MAX_LOCATIONS,
  catalogJobSchema,
  clampCatalogLocations,
  companyJobsResponseSchema,
  companyJobSourceSchema,
} from "./jobCatalog";

describe("job catalog contracts (D-174-job-catalog)", () => {
  it("ships with the switch on since the D-394 release (owner, Nov 24: jobs list live once sources are verified)", () => {
    expect(JOB_CATALOG_ENABLED).toBe(true);
  });

  it("companyJobSourceSchema rejects unknown fields", () => {
    const base = {
      companyId: 1,
      provider: "greenhouse",
      boardToken: "stripe",
      evidenceUrl: "https://stripe.com/jobs",
      status: "verified",
    };
    expect(() => companyJobSourceSchema.parse({ ...base, unexpected: true })).toThrow();
  });

  it("companyJobSourceSchema accepts every catalog provider and refuses others", () => {
    const base = {
      companyId: 1,
      boardToken: "test",
      evidenceUrl: "https://example.com/jobs",
      status: "verified",
    };
    expect(companyJobSourceSchema.safeParse({ ...base, provider: "greenhouse" }).success).toBe(true);
    expect(companyJobSourceSchema.safeParse({ ...base, provider: "ashby" }).success).toBe(true);
    expect(companyJobSourceSchema.safeParse({ ...base, provider: "lever" }).success).toBe(true);
    for (const provider of ["workable", "personio", "teamtailor", "recruitee", "jobtech"]) {
      expect(companyJobSourceSchema.safeParse({ ...base, provider }).success).toBe(true);
    }
    // SEARCH-jobs-workday: workday is a catalog provider now. Admission is per host+site in sourceAdmission, so the
    // schema accepting the name grants no permission; the refused name here is one no adapter reads.
    expect(companyJobSourceSchema.safeParse({ ...base, provider: "workday" }).success).toBe(true);
    expect(companyJobSourceSchema.safeParse({ ...base, provider: "icims" }).success).toBe(false);
  });

  it("catalogJobSchema rejects unknown fields and out-of-range levels", () => {
    const base = {
      id: 7,
      companyId: 1,
      sourceId: 2,
      externalId: "abc",
      title: "Designer",
      rawLocation: "Bengaluru",
      locations: ["Bengaluru"],
      workMode: "hybrid",
      department: null,
      jobFunction: null,
      level: 5,
      applyUrl: "https://boards.greenhouse.io/stripe/jobs/1",
      snippet: "x",
      publishedAt: null,
    };
    expect(() => catalogJobSchema.parse({ ...base, extra: 1 })).toThrow();
    expect(() => catalogJobSchema.parse({ ...base, level: 0 })).toThrow();
    expect(() => catalogJobSchema.parse({ ...base, level: 11 })).toThrow();
    expect(() => catalogJobSchema.parse({ ...base, workMode: "flying" })).toThrow();
    expect(() => catalogJobSchema.parse({ ...base, id: undefined })).toThrow();
  });

  it("companyJobsResponseSchema caps a page at 50 jobs and carries honesty fields", () => {
    const job = {
      id: 7,
      companyId: 1,
      sourceId: 2,
      externalId: "abc",
      title: "Designer",
      rawLocation: "Bengaluru",
      locations: ["Bengaluru"],
      workMode: "remote",
      department: null,
      jobFunction: null,
      level: 3,
      applyUrl: "https://boards.greenhouse.io/stripe/jobs/1",
      snippet: "x",
      publishedAt: null,
    };
    const page = {
      jobs: Array.from({ length: 50 }, () => job),
      facets: { locations: {}, levels: {}, functions: {} },
      source: null,
      syncedAt: null,
      completeness: "unavailable",
    };
    expect(companyJobsResponseSchema.parse(page).jobs).toHaveLength(50);
    expect(() => companyJobsResponseSchema.parse({ ...page, jobs: [...page.jobs, job] })).toThrow();
    expect(() => companyJobsResponseSchema.parse({ ...page, completeness: "complete-ish" })).toThrow();
  });

  it("D-761: caps a job's places at the public contract maximum of 20", () => {
    expect(JOB_CATALOG_MAX_LOCATIONS).toBe(20);
    const places = Array.from({ length: 23 }, (_, index) => `Place ${index + 1}`);
    expect(clampCatalogLocations(places)).toEqual(places.slice(0, 20));
    expect(clampCatalogLocations(places.slice(0, 20))).toEqual(places.slice(0, 20));
    expect(clampCatalogLocations([])).toEqual([]);
  });

  it("companyJobsResponseSchema accepts the optional preferredLocation applied place and refuses malformed ones (D-753)", () => {
    const page = {
      jobs: [],
      facets: { locations: {}, levels: {}, functions: {} },
      source: null,
      syncedAt: null,
      completeness: "unavailable",
    };
    expect(companyJobsResponseSchema.parse({ ...page, preferredLocation: { place: "Bengaluru, Karnataka, India", others: 2 } }).preferredLocation)
      .toEqual({ place: "Bengaluru, Karnataka, India", others: 2 });
    expect(companyJobsResponseSchema.parse({ ...page, preferredLocation: { place: null, others: 0 } }).preferredLocation)
      .toEqual({ place: null, others: 0 });
    expect(() => companyJobsResponseSchema.parse({ ...page, preferredLocation: { place: "X", others: -1 } })).toThrow();
    expect(() => companyJobsResponseSchema.parse({ ...page, preferredLocation: { place: "X", others: 0, extra: true } })).toThrow();
    expect(() => companyJobsResponseSchema.parse({ ...page, preferredLocation: { place: "", others: 0 } })).toThrow();
  });

  it("D-872: companyJobsResponseSchema accepts an opt-in total on a paged answer and rejects malformed totals", () => {
    const page = {
      jobs: [],
      facets: { locations: {}, levels: {}, functions: {} },
      source: null,
      syncedAt: null,
      completeness: "unavailable",
    };
    expect(companyJobsResponseSchema.parse(page)).not.toHaveProperty("total");
    expect(companyJobsResponseSchema.parse({ ...page, nextCursor: "50", total: 725 }).total).toBe(725);
    expect(companyJobsResponseSchema.parse({ ...page, nextCursor: null, total: 0 }).total).toBe(0);
    for (const total of [-1, 1.5, "725", null, Number.NaN]) {
      expect(() => companyJobsResponseSchema.parse({ ...page, total })).toThrow();
    }
  });
});
