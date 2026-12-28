import { describe, expect, it } from "vitest";
import type { JobsCoverageReport } from "../shared/jobsCoverage";
import { formatJobsCoverageEmail } from "./jobsCoverageEmail";

const report: JobsCoverageReport = {
  version: 1, generatedAt: "2026-12-14T12:00:00.000Z",
  window: { weekStart: "2026-12-07", weekEndExclusive: "2026-12-14T00:00:00.000Z" },
  catalog: {
    state: "ok", openJobs: 1200, readableCompanies: 4, freshMatchingCompanies: 3,
    countMismatchCompanies: 1, dueNotSweptCompanies: 0,
    oldestReadAt: "2026-12-14T11:05:00.000Z", newestReadAt: "2026-12-14T11:45:00.000Z",
    countries: [{ code: "GB", name: "United Kingdom", openJobs: 1190 }], jobsWithoutCountry: 10,
    providers: [{ provider: "ashby", sources: 4, currentlyFailingSources: 0 }, { provider: "lever", sources: 2, currentlyFailingSources: 1 }],
    failureHistory: "unavailable",
  },
  topSearched: { state: "ok", sampleSize: 5, matchingCompanies: 3, share: 0.6 },
};

describe("aggregate jobs coverage email section", () => {
  it("labels current catalog, full prior week, bounded cohort, geography and current failures accurately", () => {
    const text = formatJobsCoverageEmail(report);
    for (const part of ["Jobs coverage", "2026-12-14T12:00:00.000Z", "2026-12-07", "2026-12-14T00:00:00.000Z", "Open jobs: 1200", "Readable companies: 4", "Fresh matching companies: 3", "Read in time but count disagrees: 1", "Due and not swept: 0", "Countries: 1", "Jobs without a resolved country: 10", "3/5", "60%", "ashby: 0/4", "lever: 1/2"]) expect(text).toContain(part);
    expect(text).toMatch(/current normalized stored catalog/i);
    expect(text).toMatch(/each source's own sweep interval/i);
    expect(text).toMatch(/proves every registered source.*full careers/i);
    expect(text).toMatch(/prior full UTC week.*current matching lists/i);
    expect(text).toMatch(/up to 1,000/i);
    expect(text).toMatch(/historical.*unavailable/i);
    expect(text).not.toMatch(/companyId|sourceId|query|email|All clear|all jobs|1000\/1000/i);
  });

  it.each([
    ["disabled", "collection is disabled"], ["collecting", "full week is still collecting"],
    ["empty", "no recorded company resolutions"], ["unavailable", "search coverage is unavailable"],
  ] as const)("states %s reach data without a fabricated percentage", (state, wording) => {
    const text = formatJobsCoverageEmail({ ...report, topSearched: { state } });
    expect(text.toLowerCase()).toContain(wording);
    expect(text).not.toMatch(/\d+%|\d+\/1000/);
  });

  it("keeps a rejected or unavailable snapshot visibly unavailable instead of reporting zero", () => {
    const unavailable = formatJobsCoverageEmail({ ...report, catalog: { state: "unavailable" }, topSearched: { state: "unavailable" } });
    expect(unavailable).toMatch(/catalog.*unavailable/i);
    expect(unavailable).not.toMatch(/Open jobs: 0|Countries: 0|all clear/i);
    expect(formatJobsCoverageEmail()).toMatch(/jobs coverage.*unavailable/i);
  });

  it("refuses extra/private fields at the formatting boundary", () => {
    const text = formatJobsCoverageEmail({ ...report, email: "private-canary@example.test", companyId: 42 });
    expect(text).toMatch(/unavailable/i);
    expect(text).not.toMatch(/private-canary|companyId|Open jobs: 1200/);
  });
});
