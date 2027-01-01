import { describe, expect, it } from "vitest";
import { jobsCoverageReportSchema } from "./jobsCoverage";

const generatedAt = "2026-12-14T08:00:00.000Z";
const window = { weekStart: "2026-12-07", weekEndExclusive: "2026-12-14T00:00:00.000Z" };
const catalog = {
  state: "ok", openJobs: 4, readableCompanies: 2, freshMatchingCompanies: 1, countMismatchCompanies: 1, dueNotSweptCompanies: 0,
  oldestReadAt: "2026-12-13T08:00:00.000Z", newestReadAt: "2026-12-14T07:00:00.000Z",
  countries: [{ code: "IN", name: "India", openJobs: 3 }, { code: "US", name: "United States", openJobs: 2 }],
  jobsWithoutCountry: 1,
  providers: [{ provider: "ashby", sources: 3, currentlyFailingSources: 1 }],
  failureHistory: "unavailable",
};
const report = () => ({
  version: 1, generatedAt, window, catalog,
  topSearched: { state: "ok", sampleSize: 3, matchingCompanies: 1, share: 1 / 3 },
});
const valid = (value: object) => jobsCoverageReportSchema.safeParse(value).success;

describe("jobsCoverageReportSchema", () => {
  it("accepts exact ratios and overlapping country counts without exposing records", () => {
    expect(valid(report())).toBe(true);
  });

  it("accepts a Monday email window anchored independently from a Sunday generation clock", () => {
    expect(valid({ ...report(), generatedAt: "2026-12-13T23:59:59.999Z",
      catalog: { ...catalog, newestReadAt: "2026-12-13T23:00:00.000Z" } })).toBe(true);
  });

  it("accepts a real empty catalog and state-only missing baselines", () => {
    const empty = {
      state: "ok", openJobs: 0, readableCompanies: 0, freshMatchingCompanies: 0, countMismatchCompanies: 0, dueNotSweptCompanies: 0,
      oldestReadAt: null, newestReadAt: null, countries: [], jobsWithoutCountry: 0,
      providers: [], failureHistory: "unavailable",
    };
    for (const state of ["disabled", "unavailable", "collecting", "empty"]) {
      expect(valid({ ...report(), catalog: empty, topSearched: { state } })).toBe(true);
      expect(valid({ ...report(), topSearched: { state, sampleSize: 0 } })).toBe(false);
    }
    expect(valid({ ...report(), catalog: { state: "unavailable" }, topSearched: { state: "unavailable" } })).toBe(true);
    expect(valid({ ...report(), catalog: { state: "unavailable", openJobs: 0 } })).toBe(false);
  });

  it.each([
    { generatedAt: "2026-12-14T08:00:00Z" },
    { generatedAt: "2026-12-14T09:00:00.000+01:00" },
    { generatedAt: "2026-02-30T08:00:00.000Z" },
    { generatedAt: "2026-12-14T07:00:00.001Z", catalog: { ...catalog, newestReadAt: "2026-12-14T07:00:00.002Z" } },
    { window: { ...window, weekStart: "2026-12-08" } },
    { window: { ...window, weekEndExclusive: "2026-12-15T00:00:00.000Z" } },
    { window: { ...window, weekEndExclusive: "2026-12-14T00:00:00Z" } },
  ])("rejects a noncanonical date or incomplete UTC week: %j", patch => {
    expect(valid({ ...report(), ...patch })).toBe(false);
  });

  it.each([
    { openJobs: Number.MAX_SAFE_INTEGER + 1 }, { openJobs: -1 }, { openJobs: 1.5 },
    { freshMatchingCompanies: 3 }, { jobsWithoutCountry: 5 },
    { oldestReadAt: null }, { oldestReadAt: "2026-12-14T07:01:00.000Z" },
    { newestReadAt: "2026-12-14T08:00:00.001Z" }, { readableCompanies: 0 },
    { countries: [{ code: "IN", name: "India", openJobs: 4 }] },
    { countries: [{ code: "IN", name: "India", openJobs: 1 }] },
    { countries: [{ code: "in", name: "India", openJobs: 3 }] },
    { countries: [{ code: "IN", name: "India", openJobs: 0 }] },
    { countries: [catalog.countries[1], catalog.countries[0]] },
    { countries: [catalog.countries[0], catalog.countries[0]] },
    { providers: [{ provider: "ashby", sources: 1, currentlyFailingSources: 2 }] },
    { providers: [{ provider: "ashby", sources: 0, currentlyFailingSources: 0 }] },
    // SEARCH-jobs-workday: workday is a catalog provider now, so the unknown provider here is one no adapter reads.
    { providers: [{ provider: "icims", sources: 2, currentlyFailingSources: 0 }] },
    { providers: [...catalog.providers, ...catalog.providers] },
    { providers: [{ provider: "lever", sources: 1, currentlyFailingSources: 0 }, ...catalog.providers] },
    { failureHistory: "available" },
  ])("rejects inconsistent catalog counts, ordering, or read evidence: %j", patch => {
    expect(valid({ ...report(), catalog: { ...catalog, ...patch } })).toBe(false);
  });

  it.each([
    { sampleSize: 0 }, { sampleSize: 1001 }, { sampleSize: 2.5 },
    { matchingCompanies: 4 }, { matchingCompanies: -1 }, { share: 0.33 }, { share: NaN },
  ])("rejects an invented cohort denominator or rounded share: %j", patch => {
    expect(valid({ ...report(), topSearched: { ...report().topSearched, ...patch } })).toBe(false);
  });

  it("requires catalog evidence for a computed cohort and bounds its matched subset", () => {
    expect(valid({ ...report(), catalog: { state: "unavailable" } })).toBe(false);
    expect(valid({ ...report(), topSearched: { state: "ok", sampleSize: 3, matchingCompanies: 2, share: 2 / 3 } })).toBe(false);
  });

  it("rejects private or accidental properties at every boundary", () => {
    for (const value of [
      { ...report(), companyKey: "directory:private" },
      { ...report(), window: { ...window, rawSearch: "private" } },
      { ...report(), catalog: { ...catalog, companyIds: [1] } },
      { ...report(), catalog: { ...catalog, countries: [{ ...catalog.countries[0], domain: "private.example" }] } },
      { ...report(), catalog: { ...catalog, providers: [{ ...catalog.providers[0], error: "driver error" }] } },
      { ...report(), topSearched: { ...report().topSearched, companyKeys: [] } },
    ]) expect(valid(value)).toBe(false);
  });
});
