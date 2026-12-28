import { describe, expect, it, vi } from "vitest";
import { jobsCoverageReportSchema } from "../shared/jobsCoverage";
import { REACH_TELEMETRY_ENABLED } from "../shared/reach";
import type { ReachCompanyWeek, ReachWeekRows } from "./reachStore";
import { createJobsCoverage, type JobsCoverageCatalogSnapshot, type JobsCoverageCountry, type JobsCoverageDeps } from "./jobsCoverage";

const now = new Date("2026-12-14T08:00:00.000Z");
const window = { weekStart: "2026-12-07", weekEndExclusive: "2026-12-14T00:00:00.000Z" };
const company = (id = 1) => ({ companyId: id, slug: `company-${id}`, domains: [`company-${id}.example`] });
const source = (id = 1): JobsCoverageCatalogSnapshot["sources"][number] => ({
  sourceId: id, companyId: id, provider: "ashby", status: "verified", evidenceUrl: `https://company-${id}.example/careers`,
  verifiedAt: "2026-12-01T00:00:00.000Z", lastFetchedAt: "2026-12-14T07:50:00.000Z", lastCount: 2,
});
const group = (id = 1, count = 2): JobsCoverageCatalogSnapshot["jobGroups"][number] => ({
  sourceId: id, companyId: id, locations: ["Bengaluru, India"], workMode: "onsite", count,
});
const snapshot = (): JobsCoverageCatalogSnapshot => ({ companies: [company()], sources: [source()], jobGroups: [group()] });
const counts = (companyKey: string, resolvedSearches = 1): ReachCompanyWeek => ({
  companyKey, resolvedSearches, reachableSearches: 0, presentUnavailableSearches: 0, noReferrerSearches: resolvedSearches, unknownSearches: 0,
});
function reach(companies: ReachCompanyWeek[] = [counts("directory:company-1")]): ReachWeekRows {
  return {
    companies, earliestStartedAt: "2026-12-01T00:00:00.000Z", searchers: [],
    collectionDays: Array.from({ length: 7 }, (_, index) => ({
      dayUtc: `2026-12-${String(index + 7).padStart(2, "0")}`, hashKeyEpoch: null, distinctState: "unavailable",
      startedAt: `2026-12-${String(index + 7).padStart(2, "0")}T00:00:00.000Z`,
    })),
  };
}
const knownCountries: Record<string, JobsCoverageCountry> = {
  "Bengaluru, India": { code: "IN", name: "India" }, India: { code: "IN", name: "India" },
  "New York, United States": { code: "US", name: "United States" },
};
function dependencies(catalog = snapshot(), rows = reach()) {
  return {
    readCatalog: vi.fn(async () => catalog), readReach: vi.fn(async () => rows), reachEnabled: () => true,
    countriesFor: vi.fn((locations: readonly string[]) => locations.flatMap(location => {
      const found = knownCountries[location]; return found ? [found] : [];
    })), onFailure: vi.fn(),
  } satisfies JobsCoverageDeps;
}

describe("createJobsCoverage", () => {
  it("projects aggregates only, including the exact one-hour cutoff", async () => {
    const deps = dependencies();
    const report = await createJobsCoverage(deps)(now);
    expect(report.window).toEqual(window);
    expect(report.generatedAt).toBe(now.toISOString());
    expect(report.catalog).toEqual({
      state: "ok", openJobs: 2, readableCompanies: 1, freshMatchingCompanies: 1, countMismatchCompanies: 0, dueNotSweptCompanies: 0,
      oldestReadAt: source().lastFetchedAt, newestReadAt: source().lastFetchedAt,
      countries: [{ code: "IN", name: "India", openJobs: 2 }], jobsWithoutCountry: 0,
      providers: [{ provider: "ashby", sources: 1, currentlyFailingSources: 0 }], failureHistory: "unavailable",
    });
    expect(report.topSearched).toEqual({ state: "ok", sampleSize: 1, matchingCompanies: 1, share: 1 });
    expect(deps.readReach).toHaveBeenCalledWith({ firstDay: "2026-12-07", lastDay: "2026-12-13" });
    expect(jobsCoverageReportSchema.safeParse(report).success).toBe(true);
    expect(JSON.stringify(report)).not.toMatch(/company-1|companyId|companyKey|evidenceUrl|hashKeyEpoch/);
  });

  // JOBS-coverage-freshness (owner, 28 Dec 2026): the snapshot judged every source against one global hour and
  // reported 1 of 714 readable companies fresh, while the catalog held 51,804 open jobs. A full sweep of one large
  // board takes many sweeps, so almost every company is legitimately mid-cycle: the bar measured the clock.
  it("judges freshness against each source's own interval, and calls only a missed sweep a fault", async () => {
    const perOrg = (overrides: Partial<JobsCoverageCatalogSnapshot["sources"][number]> = {}) => ({
      ...source(), provider: "careers_page" as const, lastFetchedAt: "2026-12-14T06:00:00.000Z", ...overrides,
    });
    // A per-org board read two hours ago is inside its six-hour interval: fresh, not a fault.
    const fresh = await createJobsCoverage(dependencies({ companies: [company()], sources: [perOrg()], jobGroups: [group()] }))(now);
    expect(fresh.catalog).toMatchObject({ readableCompanies: 1, freshMatchingCompanies: 1, countMismatchCompanies: 0, dueNotSweptCompanies: 0 });
    // An hourly board read 60 minutes ago is past its 50-minute interval and waiting its turn in the sweep: neither fresh nor a fault.
    const waiting = await createJobsCoverage(dependencies({ companies: [company()], sources: [{ ...source(), lastFetchedAt: "2026-12-14T07:00:00.000Z" }], jobGroups: [group()] }))(now);
    expect(waiting.catalog).toMatchObject({ readableCompanies: 1, freshMatchingCompanies: 0, countMismatchCompanies: 0, dueNotSweptCompanies: 0 });
    // Two whole intervals with no read is a sweep it should have had: the fault.
    const missed = await createJobsCoverage(dependencies({ companies: [company()], sources: [{ ...source(), lastFetchedAt: "2026-12-14T06:00:00.000Z" }], jobGroups: [group()] }))(now);
    expect(missed.catalog).toMatchObject({ readableCompanies: 1, freshMatchingCompanies: 0, countMismatchCompanies: 0, dueNotSweptCompanies: 1 });
    // Read in time, but the stored open rows disagree with the count that read reported.
    const mismatch = await createJobsCoverage(dependencies({ companies: [company()], sources: [{ ...source(), lastCount: 3 }], jobGroups: [group()] }))(now);
    expect(mismatch.catalog).toMatchObject({ readableCompanies: 1, freshMatchingCompanies: 0, countMismatchCompanies: 1, dueNotSweptCompanies: 0 });
  });

  it.each([
    { lastFetchedAt: "2026-12-14T06:59:59.999Z", readable: 1 },
    { lastFetchedAt: "2026-12-14T08:00:00.001Z", readable: 0 },
    { lastFetchedAt: null, readable: 0 }, { lastCount: null, readable: 0 },
    { verifiedAt: null, readable: 0 }, { verifiedAt: "2026-12-14T08:00:00.001Z", readable: 0 },
    { evidenceUrl: null, readable: 0 }, { lastCount: 3, readable: 1 },
  ])("does not claim fresh agreement without successful current read evidence: %j", async ({ readable, ...patch }) => {
    const input = snapshot(); input.sources = [{ ...source(), ...patch }];
    const report = await createJobsCoverage(dependencies(input))(now);
    expect(report.catalog).toMatchObject({ state: "ok", openJobs: 2, readableCompanies: readable, freshMatchingCompanies: 0 });
    expect(report.topSearched).toMatchObject({ matchingCompanies: 0, share: 0 });
  });

  it("excludes unverified, failing, unlisted, and cross-company job groups", async () => {
    const input: JobsCoverageCatalogSnapshot = {
      companies: [company(), company(2), company(3)],
      sources: [source(), { ...source(2), status: "failing" }, { ...source(3), status: "unverified" }, source(4)],
      jobGroups: [group(), group(2, 20), group(3, 30), group(4, 40), { ...group(), companyId: 2, count: 50 }],
    };
    const report = await createJobsCoverage(dependencies(input))(now);
    expect(report.catalog).toMatchObject({ state: "ok", openJobs: 2, readableCompanies: 1, freshMatchingCompanies: 1,
      providers: [{ provider: "ashby", sources: 3, currentlyFailingSources: 1 }] });
  });

  it("counts a company once when ANY source agrees; preserves all eligible source job groups", async () => {
    const input = snapshot();
    input.sources.push({ ...source(2), companyId: 1, lastCount: 100 }, { ...source(3), companyId: 1, status: "failing" });
    input.jobGroups.push({ ...group(2, 3), companyId: 1 });
    const report = await createJobsCoverage(dependencies(input))(now);
    expect(report.catalog).toMatchObject({ state: "ok", openJobs: 5, readableCompanies: 1, freshMatchingCompanies: 1 });
  });

  it("compares each source's complete open count across vocabulary groups", async () => {
    const input = snapshot(); input.sources[0] = { ...source(), lastCount: 5 };
    input.jobGroups.push({ ...group(1, 3), locations: ["India"] });
    expect((await createJobsCoverage(dependencies(input))(now)).catalog).toMatchObject({ openJobs: 5, freshMatchingCompanies: 1 });
  });

  it("counts a proven zero-job board as readable and matching", async () => {
    const input = snapshot(); input.sources[0] = { ...source(), lastCount: 0 }; input.jobGroups = [];
    expect((await createJobsCoverage(dependencies(input))(now)).catalog).toMatchObject({
      state: "ok", openJobs: 0, readableCompanies: 1, freshMatchingCompanies: 1, countries: [], jobsWithoutCountry: 0,
    });
  });

  it("reports real empty storage with honest zero counts", async () => {
    const input: JobsCoverageCatalogSnapshot = { companies: [], sources: [], jobGroups: [] };
    expect((await createJobsCoverage(dependencies(input))(now)).catalog).toMatchObject({
      state: "ok", openJobs: 0, readableCompanies: 0, freshMatchingCompanies: 0, oldestReadAt: null, newestReadAt: null, providers: [],
    });
  });

  it("deduplicates country ancestors per job while preserving multi-country and unresolved jobs", async () => {
    const input = snapshot(); input.sources[0] = { ...source(), lastCount: 9 };
    input.jobGroups = [
      { ...group(1, 2), locations: ["Bengaluru, India", "India", "New York, United States"] },
      { ...group(1, 3), locations: ["Remote"], workMode: "remote" },
      { ...group(1, 4), locations: ["EMEA", "Springfield"] },
    ];
    const deps = dependencies(input); const report = await createJobsCoverage(deps)(now);
    expect(report.catalog).toMatchObject({ openJobs: 9, jobsWithoutCountry: 7,
      countries: [{ code: "IN", name: "India", openJobs: 2 }, { code: "US", name: "United States", openJobs: 2 }] });
    expect(deps.countriesFor).toHaveBeenCalledWith(["Remote"], "remote");
  });

  it("sorts provider counts and exposes only current failure state", async () => {
    const input = snapshot(); input.companies.push(company(2), company(3));
    input.sources.push({ ...source(2), provider: "lever", status: "failing" }, { ...source(3), provider: "greenhouse", status: "unverified" });
    expect((await createJobsCoverage(dependencies(input))(now)).catalog).toMatchObject({
      providers: [
        { provider: "ashby", sources: 1, currentlyFailingSources: 0 },
        { provider: "greenhouse", sources: 1, currentlyFailingSources: 0 },
        { provider: "lever", sources: 1, currentlyFailingSources: 1 },
      ], failureHistory: "unavailable",
    });
  });

  it("keeps telemetry disabled by default and performs no reach read", async () => {
    expect(REACH_TELEMETRY_ENABLED).toBe(false);
    const { reachEnabled: _enabled, ...deps } = dependencies();
    expect((await createJobsCoverage(deps)(now)).topSearched).toEqual({ state: "disabled" });
    expect(deps.readReach).not.toHaveBeenCalled();
  });

  it.each(["missing", "late", "incomplete"])("requires the full collection baseline: %s", async state => {
    const rows = reach();
    if (state === "missing") rows.earliestStartedAt = null;
    if (state === "late") rows.earliestStartedAt = "2026-12-07T00:00:00.001Z";
    if (state === "incomplete") rows.collectionDays.pop();
    expect((await createJobsCoverage(dependencies(snapshot(), rows))(now)).topSearched).toEqual({ state: "collecting" });
  });

  it("allows collection starting exactly on Monday, and distinguishes empty from missing", async () => {
    const rows = reach([counts("directory:company-1", 0)]); rows.earliestStartedAt = `${window.weekStart}T00:00:00.000Z`;
    expect((await createJobsCoverage(dependencies(snapshot(), rows))(now)).topSearched).toEqual({ state: "empty" });
  });

  it("merges discovered aliases before ranking and uses the actual tiny denominator", async () => {
    const rows = reach([counts("directory:company-1", 1), counts("discovered:company-1.example", 2),
      counts("discovered:uncovered.example", 3), counts("directory:unlisted", 2)]);
    expect((await createJobsCoverage(dependencies(snapshot(), rows))(now)).topSearched).toEqual({
      state: "ok", sampleSize: 3, matchingCompanies: 1, share: 1 / 3,
    });
  });

  it.each([
    { domains: ["company-1.example"], discovered: "jobs.eu.company-1.example" },
    { domains: ["jobs.eu.company-1.example", "work.company-1.example"], discovered: "company-1.example" },
  ])("counts a directory company and its discovered parent or subdomain once: $discovered", async ({ domains, discovered }) => {
    const input = snapshot();
    input.companies = [{ ...company(), domains }];
    const rows = reach([counts(`discovered:${discovered}`), counts("directory:company-1")]);
    expect((await createJobsCoverage(dependencies(input, rows))(now)).topSearched).toEqual({
      state: "ok", sampleSize: 1, matchingCompanies: 1, share: 1,
    });
  });

  it("keeps sibling domains and partial-label suffixes separate in both directions", async () => {
    const input = snapshot();
    input.companies = [{ ...company(), domains: ["jobs.company-1.example"] }];
    const rows = reach([counts("directory:company-1"), counts("discovered:careers.company-1.example"),
      counts("discovered:newjobs.company-1.example"), counts("discovered:obs.company-1.example")]);
    expect((await createJobsCoverage(dependencies(input, rows))(now)).topSearched).toEqual({
      state: "ok", sampleSize: 4, matchingCompanies: 1, share: 1 / 4,
    });
  });

  it("prefers an exact domain over other companies' parent and child domains", async () => {
    const input = snapshot();
    input.companies = [company(2), { ...company(3), domains: ["jobs.eu.company-2.example"] },
      { ...company(), domains: ["eu.company-2.example"] }];
    const rows = reach([counts("discovered:eu.company-2.example")]);
    expect((await createJobsCoverage(dependencies(input, rows))(now)).topSearched).toEqual({
      state: "ok", sampleSize: 1, matchingCompanies: 1, share: 1,
    });
  });

  it.each([
    ["east.group.example", "west.group.example", "group.example"],
    ["group.example", "east.group.example", "jobs.east.group.example"],
    ["group.example", "jobs.east.group.example", "east.group.example"],
  ])("leaves a discovery spanning %s and %s uncovered in either directory order", async (first, second, discovered) => {
    const owners = [{ ...company(), domains: [first] }, { ...company(2), domains: [second] }];
    const rows = reach([counts("directory:company-1"), counts("directory:company-2"), counts(`discovered:${discovered}`)]);
    for (const companies of [owners, [...owners].reverse()]) {
      expect((await createJobsCoverage(dependencies({ ...snapshot(), companies }, rows))(now)).topSearched).toEqual({
        state: "ok", sampleSize: 3, matchingCompanies: 1, share: 1 / 3,
      });
    }
  });

  it("combines subdomain searches with directory searches before the 1,000-company cutoff", async () => {
    const rows = reach([counts("directory:company-1", 6), counts("discovered:jobs.company-1.example", 6),
      ...Array.from({ length: 1000 }, (_, i) => counts(`discovered:outside-${i}.example`, 10))]);
    expect((await createJobsCoverage(dependencies(snapshot(), rows))(now)).topSearched).toEqual({
      state: "ok", sampleSize: 1000, matchingCompanies: 1, share: 1 / 1000,
    });
  });

  it("ranks ALL rows after alias reconciliation before selecting 1,000", async () => {
    const rows = reach([counts("directory:company-1", 6), counts("discovered:company-1.example", 6),
      ...Array.from({ length: 1000 }, (_, i) => counts(`discovered:outside-${String(i).padStart(4, "0")}.example`, 10))]);
    expect((await createJobsCoverage(dependencies(snapshot(), rows))(now)).topSearched).toEqual({
      state: "ok", sampleSize: 1000, matchingCompanies: 1, share: 1 / 1000,
    });
  });

  it("breaks equal search counts by canonical company key", async () => {
    const rows = reach([counts("directory:company-1", 10),
      ...Array.from({ length: 1000 }, (_, i) => counts(`directory:a-${String(i).padStart(4, "0")}`, 10))]);
    expect((await createJobsCoverage(dependencies(snapshot(), rows))(now)).topSearched).toMatchObject({ sampleSize: 1000, matchingCompanies: 0, share: 0 });
  });

  it("uses the previous UTC week for Sunday and Monday anchors independently of the clock", async () => {
    const read = createJobsCoverage({ ...dependencies(), reachEnabled: () => false });
    const sunday = new Date("2026-12-13T23:59:59.999Z");
    expect((await read(sunday)).window).toEqual({ weekStart: "2026-11-30", weekEndExclusive: "2026-12-07T00:00:00.000Z" });
    expect((await read(sunday, new Date("2026-12-14T00:00:00.000Z"))).window).toEqual(window);
    expect((await read(now, new Date("2026-12-14T23:59:59.999Z"))).window).toEqual(window);
  });

  it.each([NaN, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])("refuses malformed catalog counts: %s", async count => {
    const input = snapshot(); input.jobGroups[0] = group(1, count);
    const deps = dependencies(input); const report = await createJobsCoverage(deps)(now);
    expect(report.catalog).toEqual({ state: "unavailable" }); expect(report.topSearched).toEqual({ state: "unavailable" });
    expect(deps.onFailure).toHaveBeenCalledWith("catalog_invalid");
  });

  it("refuses unsafe catalog sums and duplicate source or company identities", async () => {
    for (const input of [
      { ...snapshot(), jobGroups: [group(1, Number.MAX_SAFE_INTEGER), { ...group(1, 1), locations: ["India"] }] },
      { ...snapshot(), sources: [source(), source()] },
      { ...snapshot(), companies: [company(), { ...company(2), domains: company().domains }] },
      { ...snapshot(), sources: [{ ...source(), lastFetchedAt: "not a date" }] },
    ]) expect((await createJobsCoverage(dependencies(input))(now)).catalog).toEqual({ state: "unavailable" });
  });

  it.each(["key", "count", "subset", "duplicate", "day", "unsafe-total"])("refuses malformed REACH rows: %s", async defect => {
    const rows = reach();
    if (defect === "key") rows.companies = [counts("raw private search")];
    if (defect === "count") rows.companies = [counts("directory:company-1", Number.MAX_SAFE_INTEGER + 1)];
    if (defect === "subset") rows.companies = [{ ...counts("directory:company-1"), reachableSearches: 2 }];
    if (defect === "duplicate") rows.companies.push(counts("directory:company-1"));
    if (defect === "day") rows.collectionDays.push({ dayUtc: "2026-12-14", startedAt: "2026-12-14T00:00:00.000Z", distinctState: "unavailable", hashKeyEpoch: null });
    if (defect === "unsafe-total") rows.companies = [counts("directory:company-1", Number.MAX_SAFE_INTEGER), counts("discovered:other.example", 1)];
    const deps = dependencies(snapshot(), rows);
    expect((await createJobsCoverage(deps)(now)).topSearched).toEqual({ state: "unavailable" });
    expect(deps.onFailure).toHaveBeenCalledWith("reach_invalid");
  });

  it("returns unavailable for failed reads without leaking driver errors or pretending zero", async () => {
    const deps = dependencies(); deps.readCatalog.mockRejectedValue(new Error("private driver SQL"));
    const failed = await createJobsCoverage(deps)(now);
    expect(failed.catalog).toEqual({ state: "unavailable" }); expect(failed.topSearched).toEqual({ state: "unavailable" });
    expect(deps.onFailure).toHaveBeenCalledWith("catalog_read_failed"); expect(deps.readReach).not.toHaveBeenCalled();
    const reachDeps = dependencies(); reachDeps.readReach.mockRejectedValue(new Error("private telemetry"));
    const report = await createJobsCoverage(reachDeps)(now);
    expect(report.catalog.state).toBe("ok"); expect(report.topSearched).toEqual({ state: "unavailable" });
    expect(reachDeps.onFailure).toHaveBeenCalledWith("reach_read_failed"); expect(JSON.stringify(report)).not.toContain("private");
  });

  it("refuses bad country resolver output instead of silently losing location coverage", async () => {
    const deps = dependencies(); deps.countriesFor.mockReturnValue([{ code: "??", name: "guessed" }]);
    expect((await createJobsCoverage(deps)(now)).catalog).toEqual({ state: "unavailable" });
    expect(deps.onFailure).toHaveBeenCalledWith("catalog_invalid");
  });
});
