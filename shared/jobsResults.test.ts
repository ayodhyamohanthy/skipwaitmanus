import { describe, expect, it } from "vitest";
import { JOB_CATALOG_MAX_LOCATIONS } from "./jobCatalog";
import { JOB_FUNCTIONS } from "./jobFunctions";
import { JOB_LEVEL_LABELS } from "./jobLevel";
import { SEARCH_QUERY_MAX } from "./search";
import {
  EMPTY_JOBS_RESULTS_FACETS,
  JOBS_RESULTS_EMPLOYMENT_TYPES,
  JOBS_RESULTS_MAX_COMPANIES,
  JOBS_RESULTS_MAX_OFFSET,
  JOBS_RESULTS_PAGE_SIZE,
  JOBS_RESULTS_V2,
  jobsResultsCompanyFacetSchema,
  jobsResultsEmploymentTypeSchema,
  jobsResultsFacetsSchema,
  jobsResultsJobSchema,
  jobsResultsPostedSalaryFilterSchema,
  jobsResultsPostedSalarySchema,
  jobsResultsPostingAge,
  jobsResultsQuerySchema,
  jobsResultsReferrerFilterSchema,
  jobsResultsResponseSchema,
  jobsResultsSalaryPeriodSchema,
  jobsResultsSortSchema,
  buildJobsResultsSearch,
  jobsResultsPageCount,
  jobsResultsPageOffset,
  jobsResultsPagination,
  readJobsResultsUrl,
  locatedJobsNoMatchSentence,
  JOBS_RESULTS_URL_ERROR,
  JOB_SEARCH_QUERY_WORDS,
  isBareJobSearchQuery,
  companyFirstRemoteQuery,
  isBareRemotePhrase,
  isRemoteJobsQuery,
  leadingPlaceCandidate,
  inPlaceRemoteQuery,
  placeFirstRemoteQuery,
  placeFirstWorkModeQuery,
  placeOnlyJobQuery,
  roleRemotePlaceQuery,
  remoteInPlace,
  splitLeadingRemote,
  splitLeadingRemoteQuery,
  splitEmploymentTypeQuery,
  splitCareerStageQuery,
  stripJobSearchWord,
} from "./jobsResults";

const job = {
  id: 7,
  companySlug: "example",
  companyName: "Example",
  title: "Software engineer",
  locations: ["Bengaluru", "London"],
  workMode: "hybrid",
  department: "Platform",
  jobFunction: "Engineering",
  level: 5,
  applyUrl: "https://careers.example.com/jobs/7",
  snippet: "A stored summary, not the full job description.",
  publishedAt: "2026-12-01T12:00:00.000Z",
  referrerPresence: "none",
  employmentType: "full_time",
  postedSalary: { min: 100000, max: 140000, currency: "USD", period: "year" },
};
const facets = {
  locations: { Bengaluru: 4 },
  companies: [{ slug: "example", name: "Example", count: 5 }],
  workModes: { remote: 2 },
  levels: { "5": 3 },
  functions: { Engineering: 5 },
  posted: { day: 1, week: 3, month: 7 },
  employmentTypes: { full_time: 4 },
  postedSalary: { posted: 3 },
  referrer: { verified: 2 },
  industries: { Technology: 5 },
};
const page = { jobs: [job], total: 1, facets, nextOffset: null };

describe("jobs results contracts (SEARCH-jobs-results-page)", () => {
  it("releases catalog results, pages by 50 and bounds offsets independently of catalog size", () => {
    expect(JOBS_RESULTS_V2).toBe(true);
    expect(JOBS_RESULTS_PAGE_SIZE).toBe(50);
    expect(JOBS_RESULTS_MAX_OFFSET).toBe(1_000_000);
  });

  it("normalizes browse, Unicode text and HTTP filter values", () => {
    expect(jobsResultsQuerySchema.parse({})).toEqual({ q: "", offset: 0 });
    expect(jobsResultsQuerySchema.parse({ q: "  工程師  ", location: "  London  ", level: "5", offset: "50" }))
      .toEqual({ q: "工程師", location: "London", level: 5, offset: 50 });
    expect(jobsResultsQuerySchema.parse({ q: "   ", location: "  " }).q).toBe("");
    expect(jobsResultsQuerySchema.parse({ q: "x".repeat(200), offset: JOBS_RESULTS_MAX_OFFSET }).offset)
      .toBe(JOBS_RESULTS_MAX_OFFSET);
  });

  it("accepts an optional location-first ranking place without filtering the rest out (D-441)", () => {
    expect(jobsResultsQuerySchema.parse({ q: "dev", loc: "  India  " })).toEqual({ q: "dev", loc: "India", offset: 0 });
    expect(jobsResultsQuerySchema.parse({ q: "dev", loc: "   " })).toEqual({ q: "dev", loc: undefined, offset: 0 });
    expect(jobsResultsQuerySchema.parse({ q: "dev" })).toEqual({ q: "dev", offset: 0 });
  });

  it("reuses catalog levels and the existing function taxonomy", () => {
    for (const level of Object.keys(JOB_LEVEL_LABELS)) {
      expect(jobsResultsQuerySchema.parse({ level }).level).toBe(Number(level));
      expect(jobsResultsQuerySchema.parse({ level: Number(level) }).level).toBe(Number(level));
    }
    for (const fn of JOB_FUNCTIONS) expect(jobsResultsQuerySchema.parse({ function: fn }).function).toBe(fn);
    for (const workMode of ["onsite", "hybrid", "remote", "unknown"]) {
      expect(jobsResultsQuerySchema.parse({ workMode }).workMode).toBe(workMode);
    }
    for (const posted of ["day", "week", "month"]) expect(jobsResultsQuerySchema.parse({ posted }).posted).toBe(posted);
  });

  it("normalizes multi-select company slugs and sort options (JOBS-filters-company-sort, D-503)", () => {
    expect(JOBS_RESULTS_MAX_COMPANIES).toBe(25);
    expect(jobsResultsSortSchema.options).toEqual(["newest", "relevant"]);
    expect(jobsResultsQuerySchema.parse({ company: "stripe", sort: "relevant" }))
      .toEqual({ q: "", company: ["stripe"], sort: "relevant", offset: 0 });
    expect(jobsResultsQuerySchema.parse({ company: ["stripe", "openai", "stripe"], sort: "newest" }))
      .toEqual({ q: "", company: ["stripe", "openai"], sort: "newest", offset: 0 });
    expect(jobsResultsQuerySchema.parse({ company: "stripe,openai" }))
      .toEqual({ q: "", company: ["stripe", "openai"], offset: 0 });
    expect(jobsResultsQuerySchema.parse({ company: "" })).toEqual({ q: "", offset: 0 });
    expect(jobsResultsCompanyFacetSchema.parse({ slug: "openai", name: "OpenAI", count: 42 }))
      .toEqual({ slug: "openai", name: "OpenAI", count: 42 });
  });

  it("normalizes employment type, posted salary, verified referrer and industry filters (JOBS-filters-more, D-501)", () => {
    expect(JOBS_RESULTS_EMPLOYMENT_TYPES).toEqual(["full_time", "part_time", "contract", "temporary", "internship"]);
    expect(jobsResultsEmploymentTypeSchema.options).toEqual(JOBS_RESULTS_EMPLOYMENT_TYPES);
    expect(jobsResultsPostedSalaryFilterSchema.options).toEqual(["posted"]);
    expect(jobsResultsReferrerFilterSchema.options).toEqual(["verified"]);
    expect(jobsResultsSalaryPeriodSchema.options).toEqual(["year", "month", "day", "hour"]);
    expect(jobsResultsQuerySchema.parse({ employmentType: "full_time", postedSalary: "posted", referrer: "verified", industry: "  Technology  " }))
      .toEqual({ q: "", employmentType: "full_time", postedSalary: "posted", referrer: "verified", industry: "Technology", offset: 0 });
    for (const employmentType of JOBS_RESULTS_EMPLOYMENT_TYPES) {
      expect(jobsResultsQuerySchema.parse({ employmentType }).employmentType).toBe(employmentType);
    }
    expect(jobsResultsQuerySchema.parse({ industry: "   " }).industry).toBeUndefined();
  });

  it("accepts only a posted salary that states an amount in a supported currency and period", () => {
    expect(jobsResultsPostedSalarySchema.parse({ min: 0, max: null, currency: null, period: null }))
      .toEqual({ min: 0, max: null, currency: null, period: null });
    expect(jobsResultsPostedSalarySchema.parse({ min: 100, max: 200, currency: "INR", period: "month" }))
      .toEqual({ min: 100, max: 200, currency: "INR", period: "month" });
    for (const invalid of [
      { min: null, max: null, currency: "USD", period: "year" },
      { min: -1, max: null, currency: "USD", period: "year" },
      { min: 1, max: 2, currency: "usd", period: "year" },
      { min: 1, max: 2, currency: "US", period: "year" },
      { min: 1, max: 2, currency: "USD", period: "week" },
      { min: 1, max: 2, currency: "USD", period: "year", extra: true },
      { min: 1.5, max: null, currency: "USD", period: "year" },
      { min: 2_147_483_648, max: null, currency: "USD", period: "year" },
    ]) expect(jobsResultsPostedSalarySchema.safeParse(invalid).success).toBe(false);
  });

  it.each([
    { q: "x".repeat(201) }, { q: ["engineer"] }, { q: null },
    { location: "x".repeat(201) }, { location: ["London"] },
    { company: "UPPERCASE" }, { company: ["stripe", "bad slug"] },
    { company: Array.from({ length: 26 }, (_, i) => `co-${i}`) },
    { sort: "oldest" }, { sort: ["relevant"] },
    { employmentType: "unknown" }, { employmentType: "freelance" }, { employmentType: ["full_time"] },
    { postedSalary: "yes" }, { postedSalary: true }, { postedSalary: "posted,posted" },
    { referrer: "present" }, { referrer: true },
    { industry: "x".repeat(81) }, { industry: ["Technology"] }, { industry: 5 },
    { level: "Senior" }, { level: "0" }, { level: 11 }, { level: "1.5" },
    { function: "Invented" }, { function: ["Engineering"] },
    { posted: "year" }, { workMode: "flying" }, { extra: true },
    { offset: -1 }, { offset: 1.5 }, { offset: true }, { offset: null },
    { offset: "" }, { offset: " 50 " }, { offset: "5e1" }, { offset: "0x32" },
    { offset: ["50"] }, { offset: Number.NaN }, { offset: Infinity },
    { offset: Number.MAX_SAFE_INTEGER + 1 }, { offset: JOBS_RESULTS_MAX_OFFSET + 1 },
    { offset: String(JOBS_RESULTS_MAX_OFFSET + 1) },
  ])("refuses malformed or unsupported query: %j", input => {
    expect(jobsResultsQuerySchema.safeParse(input).success).toBe(false);
  });

  it("D-761: keeps the 20-location contract cap shared with the catalog clamp", () => {
    const places = Array.from({ length: JOB_CATALOG_MAX_LOCATIONS }, (_, index) => `City ${index}`);
    expect(jobsResultsJobSchema.parse({ ...job, locations: places }).locations).toEqual(places);
    expect(jobsResultsJobSchema.safeParse({ ...job, locations: [...places, "One more"] }).success).toBe(false);
  });

  it("serves catalog data, deduplicates locations and preserves honest nullable fields", () => {
    const parsed = jobsResultsJobSchema.parse({ ...job, locations: ["London", "London", "Bengaluru"],
      publishedAt: null, department: null, jobFunction: null, referrerPresence: "present", snippet: "" });
    expect(parsed.locations).toEqual(["London", "Bengaluru"]);
    expect(parsed.publishedAt).toBeNull();
    expect(parsed.referrerPresence).toBe("present");
    expect(parsed.employmentType).toBe("full_time");
    expect(parsed.postedSalary).toEqual({ min: 100000, max: 140000, currency: "USD", period: "year" });
    const unstated = jobsResultsJobSchema.parse({ ...job, employmentType: null, postedSalary: null });
    expect(unstated.employmentType).toBeNull();
    expect(unstated.postedSalary).toBeNull();
    expect(jobsResultsJobSchema.parse({ ...job, id: Number.MAX_SAFE_INTEGER, snippet: "x".repeat(400) }).id)
      .toBe(Number.MAX_SAFE_INTEGER);
  });

  it.each(["http://careers.example.com/job", "https://careers.example.com/job"])("accepts web Apply link %s", applyUrl => {
    expect(jobsResultsJobSchema.parse({ ...job, applyUrl }).applyUrl).toBe(applyUrl);
  });

  it.each([
    "javascript:alert(1)", "data:text/html,test", "ftp://careers.example.com/job",
    "//careers.example.com/job", "https://user:password@careers.example.com/job", "/job/7",
  ])("refuses unsafe Apply link %s", applyUrl => {
    expect(jobsResultsJobSchema.safeParse({ ...job, applyUrl }).success).toBe(false);
  });

  it.each([
    { id: 0 }, { id: -1 }, { id: 1.5 }, { id: "7" }, { id: Number.MAX_SAFE_INTEGER + 1 },
    { companySlug: "" }, { companyName: "" }, { title: "" }, { level: 0 },
    { locations: [""] }, { locations: Array.from({ length: 21 }, (_, i) => `City ${i}`) },
    { workMode: "flying" }, { jobFunction: "Invented" }, { snippet: "x".repeat(401) },
    { publishedAt: "yesterday" }, { referrerPresence: "available" },
    { employmentType: "unknown" }, { employmentType: "paid" },
    { postedSalary: { min: null, max: null, currency: null, period: null } },
    { postedSalary: { min: 1, max: 2, currency: "usd", period: "year" } },
    { description: "Never pretend the stored snippet is a full description" }, { referrerCount: 3 },
  ])("refuses malformed or private job fields: %j", invalid => {
    expect(jobsResultsJobSchema.safeParse({ ...job, ...invalid }).success).toBe(false);
  });

  it("requires all facet dimensions, with optional companies list, sparse known options and safe counts", () => {
    expect(jobsResultsFacetsSchema.parse(facets)).toEqual(facets);
    expect(jobsResultsFacetsSchema.parse(EMPTY_JOBS_RESULTS_FACETS)).toEqual({
      locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {},
      employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {},
    });
    const withoutCompanies = Object.fromEntries(Object.entries(facets).filter(([key]) => key !== "companies"));
    expect(jobsResultsFacetsSchema.parse(withoutCompanies)).toEqual(withoutCompanies);
    for (const dimension of ["locations", "workModes", "levels", "functions", "posted"]) {
      const missing = Object.fromEntries(Object.entries(facets).filter(([key]) => key !== dimension));
      expect(jobsResultsFacetsSchema.safeParse(missing).success).toBe(false);
    }
    // JOBS-filters-more facets are additive: an older response without them still parses.
    for (const dimension of ["employmentTypes", "postedSalary", "referrer", "industries"]) {
      const legacy = Object.fromEntries(Object.entries(facets).filter(([key]) => key !== dimension));
      const parsed = jobsResultsFacetsSchema.parse(legacy);
      expect(parsed[dimension as keyof typeof parsed]).toBeUndefined();
      const missing = Object.fromEntries(Object.entries(facets).filter(([key]) => key !== dimension));
      expect(jobsResultsFacetsSchema.safeParse(missing).success).toBe(true);
    }
    for (const invalid of [
      { companies: [{ slug: "BAD_SLUG", name: "Example", count: 1 }] },
      { companies: [{ slug: "example", name: "", count: 1 }] },
      { companies: [{ slug: "example", name: "Example", count: -1 }] },
      { workModes: { flying: 1 } }, { levels: { "11": 1 } }, { functions: { Invented: 1 } },
      { posted: { year: 1 } }, { locations: { London: -1 } }, { locations: { London: 1.5 } },
      { employmentTypes: { unknown: 1 } }, { employmentTypes: { full_time: -1 } },
      { postedSalary: { other: 1 } }, { referrer: { present: 1 } }, { industries: { "": 1 } },
      { locations: { London: Number.MAX_SAFE_INTEGER + 1 } }, { extra: {} },
    ]) expect(jobsResultsFacetsSchema.safeParse({ ...facets, ...invalid }).success).toBe(false);
  });

  it("round-trips a strict response and permits disjunctive counts above filtered total", () => {
    const parsed = jobsResultsResponseSchema.parse(JSON.parse(JSON.stringify(page)));
    expect(parsed).toEqual(page);
    expect(parsed.facets.posted.month).toBeGreaterThan(parsed.total);
    expect(jobsResultsResponseSchema.parse({ jobs: [], total: 0, facets: EMPTY_JOBS_RESULTS_FACETS, nextOffset: null }).jobs)
      .toEqual([]);
  });

  it("D-755/D-452 (8): carries an optional list-level updatedAt and refuses a malformed one", () => {
    const timed = { ...page, updatedAt: "2026-12-19T14:40:00.000Z" };
    expect(jobsResultsResponseSchema.parse(timed)).toEqual(timed);
    expect(jobsResultsResponseSchema.parse(page).updatedAt).toBeUndefined();
    for (const updatedAt of ["yesterday", "2026-12-19", 1766155200000, null, ""]) {
      expect(jobsResultsResponseSchema.safeParse({ ...page, updatedAt }).success).toBe(false);
    }
  });

  it("D-773: carries an optional correctedQuery and accepts exact=1 in the query", () => {
    const corrected = { ...page, correctedQuery: "Stripe" };
    expect(jobsResultsResponseSchema.parse(corrected)).toEqual(corrected);
    // D-835: the corrected words of a mixed company-and-role query, the same one field.
    const mixed = { ...page, correctedQuery: "Stripe software engineer" };
    expect(jobsResultsResponseSchema.parse(mixed)).toEqual(mixed);
    expect(jobsResultsResponseSchema.parse(page).correctedQuery).toBeUndefined();
    for (const correctedQuery of ["", "  ", "x".repeat(161), 7, null]) {
      expect(jobsResultsResponseSchema.safeParse({ ...page, correctedQuery }).success).toBe(false);
    }
    expect(jobsResultsQuerySchema.parse({ q: "stirpe", exact: "1" }).exact).toBe("1");
    expect(jobsResultsQuerySchema.parse({ q: "stirpe" }).exact).toBeUndefined();
    for (const exact of ["0", "true", 1, ""]) {
      expect(jobsResultsQuerySchema.safeParse({ q: "stirpe", exact }).success).toBe(false);
    }
  });

  it("allows a full next page, final page and an exhausted offset", () => {
    const jobs = Array.from({ length: 50 }, (_, i) => ({ ...job, id: i + 1 }));
    expect(jobsResultsResponseSchema.parse({ ...page, jobs, total: 51, nextOffset: 50 }).nextOffset).toBe(50);
    expect(jobsResultsResponseSchema.parse({ ...page, jobs: [], total: 1 }).jobs).toEqual([]);
  });

  it.each([
    { total: -1 }, { total: 0 }, { total: "1" }, { total: Number.MAX_SAFE_INTEGER + 1 },
    { extra: true }, { nextOffset: "50" }, { nextOffset: 0 }, { nextOffset: 0.5 },
    { nextOffset: JOBS_RESULTS_MAX_OFFSET + 1 }, { jobs: [], nextOffset: 50, total: 100 },
    { nextOffset: 1, total: 2 }, { jobs: Array.from({ length: 51 }, () => job), total: 51 },
  ])("refuses malformed response or impossible pagination: %j", invalid => {
    expect(jobsResultsResponseSchema.safeParse({ ...page, ...invalid }).success).toBe(false);
  });
});

// JOBS-numbered-pages (D-612): /jobs pages 50 roles at a time with 1-based numbered page links in the address.
describe("numbered jobs pages (JOBS-numbered-pages, D-612)", () => {
  const pageItem = (n: number) => ({ kind: "page", page: n });
  const ellipsis = { kind: "ellipsis", key: expect.stringMatching(/^ellipsis-\d+-\d+$/) };

  it("maps a 1-based page number to a 50-role offset and counts the last page", () => {
    expect(JOBS_RESULTS_PAGE_SIZE).toBe(50);
    expect(jobsResultsPageOffset(1)).toBe(0);
    expect(jobsResultsPageOffset(2)).toBe(50);
    expect(jobsResultsPageOffset(4)).toBe(150);
    expect(jobsResultsPageCount(0)).toBe(1);
    expect(jobsResultsPageCount(1)).toBe(1);
    expect(jobsResultsPageCount(50)).toBe(1);
    expect(jobsResultsPageCount(51)).toBe(2);
    expect(jobsResultsPageCount(120)).toBe(3);
  });

  it("shows the first page, the two pages either side of the current one, an ellipsis and the last page", () => {
    expect(jobsResultsPagination(1, 500)).toMatchObject({ page: 1, lastPage: 10, previous: null, next: 2 });
    expect(jobsResultsPagination(1, 500).items).toEqual([pageItem(1), pageItem(2), pageItem(3), ellipsis, pageItem(10)]);
    const middle = jobsResultsPagination(5, 500);
    expect(middle).toMatchObject({ page: 5, lastPage: 10, previous: 4, next: 6 });
    expect(middle.items).toEqual([pageItem(1), ellipsis, pageItem(3), pageItem(4), pageItem(5), pageItem(6), pageItem(7), ellipsis, pageItem(10)]);
    const last = jobsResultsPagination(10, 500);
    expect(last).toMatchObject({ page: 10, lastPage: 10, previous: 9, next: null });
    expect(last.items).toEqual([pageItem(1), ellipsis, pageItem(8), pageItem(9), pageItem(10)]);
  });

  it("lists every page for small totals and clamps a page past the end to the last page", () => {
    expect(jobsResultsPagination(1, 0)).toMatchObject({ page: 1, lastPage: 1, previous: null, next: null });
    expect(jobsResultsPagination(1, 0).items).toEqual([pageItem(1)]);
    expect(jobsResultsPagination(2, 51)).toMatchObject({ page: 2, lastPage: 2, previous: 1, next: null });
    expect(jobsResultsPagination(1, 51).items).toEqual([pageItem(1), pageItem(2)]);
    const small = jobsResultsPagination(4, 300);
    expect(small).toMatchObject({ page: 4, lastPage: 6, previous: 3, next: 5 });
    expect(small.items).toEqual([1, 2, 3, 4, 5, 6].map(pageItem));
    const past = jobsResultsPagination(99, 120);
    expect(past).toMatchObject({ page: 3, lastPage: 3, previous: 2, next: null });
    expect(past.items).toEqual([pageItem(1), pageItem(2), pageItem(3)]);
  });

  it("round-trips page in the /jobs address and drops it back to page 1 on a filter or sort change", () => {
    const state = readJobsResultsUrl("?q=Engineer&location=London&sort=relevant&page=3&job=7");
    expect(state).toEqual({
      filters: { q: "Engineer", location: "London", sort: "relevant" },
      selectedId: 7, page: 3, error: null,
    });
    expect(buildJobsResultsSearch(state.filters, state.selectedId, state.page)).toBe("?q=Engineer&location=London&sort=relevant&page=3&job=7");
    expect(buildJobsResultsSearch(state.filters, state.selectedId)).toBe("?q=Engineer&location=London&sort=relevant&job=7");
    expect(readJobsResultsUrl("?q=Engineer&page=1").page).toBe(1);
    expect(readJobsResultsUrl("?q=Engineer").page).toBe(1);
    for (const malformed of ["?page=0", "?page=-1", "?page=1.5", "?page=01", "?page=two", "?page=2&page=3"]) {
      expect(readJobsResultsUrl(malformed).error, malformed).toBeTruthy();
    }
  });

  it("D-773: round-trips exact=1 in the /jobs address", () => {
    const state = readJobsResultsUrl("?q=stirpe&exact=1");
    expect(state).toEqual({ filters: { q: "stirpe", exact: "1" }, selectedId: null, page: 1, error: null });
    expect(buildJobsResultsSearch(state.filters)).toBe("?q=stirpe&exact=1");
    expect(readJobsResultsUrl("?q=stirpe&exact=0").error).toBeTruthy();
  });

  it("D-1029: reads and emits loc as a ranked place on /jobs links", () => {
    const state = readJobsResultsUrl("?q=dev&loc=Bengaluru");
    expect(state).toEqual({ filters: { q: "dev", loc: "Bengaluru" }, selectedId: null, page: 1, error: null });
    expect(buildJobsResultsSearch({ q: "dev", loc: "Bengaluru" })).toBe("?q=dev&loc=Bengaluru");
    expect(buildJobsResultsSearch(state.filters, state.selectedId, state.page)).toBe("?q=dev&loc=Bengaluru");
    expect(readJobsResultsUrl("?q=dev&location=Bengaluru")).toEqual({ filters: { q: "dev", location: "Bengaluru" }, selectedId: null, page: 1, error: null });
    expect(buildJobsResultsSearch({ q: "dev", location: "Bengaluru" })).toBe("?q=dev&location=Bengaluru");
  });

  it("D-1029: location wins over loc when both arrive and the canonical URL drops loc", () => {
    const state = readJobsResultsUrl("?q=dev&location=India&loc=Bengaluru");
    expect(state.error).toBeNull();
    expect(state.filters).toEqual({ q: "dev", location: "India" });
    expect(state.filters).not.toHaveProperty("loc");
    expect(buildJobsResultsSearch(state.filters)).toBe("?q=dev&location=India");
    expect(buildJobsResultsSearch({ q: "dev", location: "India", loc: "Bengaluru" })).toBe("?q=dev&location=India");
    expect(readJobsResultsUrl("?q=dev&loc=Bengaluru&page=2").filters.loc).toBe("Bengaluru");
    expect(buildJobsResultsSearch({ q: "dev", loc: "Bengaluru" }, null, 2)).toBe("?q=dev&loc=Bengaluru&page=2");
  });

  it("D-1029: rejects a repeated or over-long loc like any single filter", () => {
    expect(readJobsResultsUrl("?q=dev&loc=India&loc=India").error).toBe(JOBS_RESULTS_URL_ERROR);
    expect(readJobsResultsUrl(`?q=dev&loc=${"x".repeat(201)}`).error).toBe(JOBS_RESULTS_URL_ERROR);
    expect(readJobsResultsUrl("?q=dev&loc=%20Bengaluru%20").filters.loc).toBe("Bengaluru");
  });

  it("D-1029: shares the located-jobs no-match sentence", () => {
    expect(locatedJobsNoMatchSentence("India", 507, true)).toBe("No more jobs in India on this page. Here are jobs in other locations.");
    expect(locatedJobsNoMatchSentence("India", 507, false)).toBe("No more jobs in India on this page.");
    expect(locatedJobsNoMatchSentence("India", 0, true)).toBe("No matching jobs in India right now. Here are jobs in other locations.");
    expect(locatedJobsNoMatchSentence("India", undefined, false)).toBe("No matching jobs in India right now.");
  });
});

describe("jobs results posting age (JOBS-newest-first, D-611)", () => {
  const now = new Date("2026-12-19T12:00:00.000Z");

  it("reads the board's own date relative to now in the visitor's locale", () => {
    expect(jobsResultsPostingAge("2026-12-19T08:00:00.000Z", now)).toBe("today");
    expect(jobsResultsPostingAge("2026-12-18T12:00:00.000Z", now)).toBe("yesterday");
    expect(jobsResultsPostingAge("2026-12-17T12:00:00.000Z", now)).toBe("2 days ago");
    expect(jobsResultsPostingAge("2026-11-28T12:00:00.000Z", now)).toBe("3 weeks ago");
    expect(jobsResultsPostingAge("2026-12-15T12:00:00.000Z", now, "es")).toBe("hace 4 días");
  });

  it("shows nothing when the board states no date or an unreadable one", () => {
    expect(jobsResultsPostingAge(null, now)).toBeNull();
    expect(jobsResultsPostingAge("", now)).toBeNull();
    expect(jobsResultsPostingAge("not a date", now)).toBeNull();
  });

  it("never shows a future date as a negative age", () => {
    expect(jobsResultsPostingAge("2026-12-20T12:00:00.000Z", now)).toBe("today");
  });
});

describe("splitLeadingRemote (SEARCH-remote-prefix-query, D-772)", () => {
  it.each([
    ["remote data analyst", { query: "data analyst", location: "remote" }],
    ["remote software engineer", { query: "software engineer", location: "remote" }],
    ["remote jobs data analyst", { query: "data analyst", location: "remote" }],
    ["remote roles data analyst", { query: "data analyst", location: "remote" }],
    ["Remote data analyst", { query: "data analyst", location: "Remote" }],
    ["  remote   data analyst ", { query: "data analyst", location: "remote" }],
  ] as const)("splits %j", (query, expected) => {
    expect(splitLeadingRemote(query)).toEqual(expected);
  });

  it.each(["remote", "remote jobs", "remote roles", "data analyst remote", "Remote roles", "data analyst", "  "])("leaves %j unchanged", query => {
    expect(splitLeadingRemote(query)).toBeNull();
  });

  it("turns a leading remote into the Remote work mode when no place or work mode was chosen", () => {
    const query = jobsResultsQuerySchema.parse({ q: "remote data analyst" });
    const split = splitLeadingRemoteQuery(query);
    expect(split).toMatchObject({ query: { q: "data analyst", workMode: "remote" }, splitQuery: "data analyst", splitWorkMode: "remote" });
    expect(split.query.location).toBeUndefined();
    expect(split.query).not.toHaveProperty("loc");
    expect(split.query).not.toHaveProperty("locDefault");
  });

  it("keeps an explicit work mode or place, and lets remote win over the connection default", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst", workMode: "hybrid" })).splitQuery).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst", location: "India" })).splitQuery).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst", loc: "India" })).splitQuery).toBeUndefined();
    const defaulted = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst", location: "India", locDefault: "1" }));
    expect(defaulted.splitQuery).toBe("data analyst");
    expect(defaulted.query).toMatchObject({ q: "data analyst", workMode: "remote" });
    expect(defaulted.query.location).toBeUndefined();
    expect(defaulted.query).not.toHaveProperty("locDefault");
  });
});

describe("stripJobSearchWord (SEARCH-role-jobs-query, D-783)", () => {
  it("holds the reviewed job-search words a seeker adds around a role", () => {
    for (const word of ["job", "jobs", "role", "roles", "opening", "openings", "position", "positions", "vacancy", "vacancies", "hiring", "career", "careers"]) {
      expect(JOB_SEARCH_QUERY_WORDS.has(word)).toBe(true);
    }
    expect(JOB_SEARCH_QUERY_WORDS.has("engineer")).toBe(false);
    expect(JOB_SEARCH_QUERY_WORDS.has("remote")).toBe(false);
  });

  it.each([
    ["engineer jobs", "engineer"],
    ["software engineer jobs", "software engineer"],
    ["data analyst jobs", "data analyst"],
    ["nurse jobs", "nurse"],
    ["engineer job", "engineer"],
    ["engineer roles", "engineer"],
    ["engineer role", "engineer"],
    ["engineer positions", "engineer"],
    ["engineer position", "engineer"],
    ["engineer openings", "engineer"],
    ["engineer opening", "engineer"],
    ["engineer vacancies", "engineer"],
    ["engineer vacancy", "engineer"],
    ["engineer hiring", "engineer"],
    ["engineer careers", "engineer"],
    ["engineer career", "engineer"],
    ["  Data   Analyst   Jobs  ", "Data Analyst"],
  ] as const)("strips the job-search word from %j", (query, kept) => {
    const stripped = stripJobSearchWord(query);
    expect(stripped?.query).toBe(kept);
    expect(stripped?.words.length).toBeGreaterThan(0);
  });

  it.each([
    ["jobs at engineer", "engineer"],
    ["careers at engineer", "engineer"],
    ["jobs for engineer", "engineer"],
  ] as const)("drops the leading pair in %j", (query, kept) => {
    expect(stripJobSearchWord(query)?.query).toBe(kept);
  });

  it("keeps the remaining words and names the removed words", () => {
    expect(stripJobSearchWord("data analyst jobs")).toEqual({ query: "data analyst", words: ["jobs"] });
    expect(stripJobSearchWord("engineer jobs in india")).toEqual({ query: "engineer in india", words: ["jobs"] });
    expect(stripJobSearchWord("jobs at stripe")).toEqual({ query: "stripe", words: ["jobs"] });
  });

  it.each(["jobs", "careers", "roles", "engineer", "  ", "", "   jobs   "])("leaves %j unchanged", query => {
    expect(stripJobSearchWord(query)).toBeNull();
  });
});

describe("isBareJobSearchQuery (SEARCH-bare-jobs-query, D-955)", () => {
  it.each([
    "jobs", "vacancies", "openings", "positions", "roles", "hiring", "careers",
    "job", "role", "opening", "position", "vacancy", "career",
    "job openings", "open positions", "job vacancies", "open roles", "  Jobs  ",
  ])("recognises %j as a bare job-search phrase", query => {
    const words = isBareJobSearchQuery(query);
    expect(words).not.toBeNull();
    expect(words!.length).toBeGreaterThan(0);
  });

  it.each([
    "engineer jobs", "data analyst roles", "jobs in bengaluru", "remote jobs", "stripe careers",
    "jobs at stripe", "open", "jobs remote", "engineer", "", "  ", "jobs in", "openings engineer",
  ])("leaves %j alone", query => {
    expect(isBareJobSearchQuery(query)).toBeNull();
  });

  it("returns the typed words lowercased", () => {
    expect(isBareJobSearchQuery("Job Openings")).toEqual(["job", "openings"]);
    expect(isBareJobSearchQuery("Open Positions")).toEqual(["open", "positions"]);
  });
});

describe("SEARCH-remote-jobs-query (D-777): bare remote-job phrases are the Remote work mode", () => {
  it.each(["remote jobs", "remote roles", "remote openings", "remote careers", "remote hiring", "remote vacancies", "remote positions", "remote work", "Remote roles"])("reads %j as the remote-only query", query => {
    expect(isRemoteJobsQuery(query)).toEqual({ location: query.trim().split(/\s+/)[0] });
  });

  it.each(["remote", "remote data analyst", "data analyst remote", "jobs remote", "remote work data analyst", "remote job", "  "])("leaves %j alone", query => {
    expect(isRemoteJobsQuery(query)).toBeNull();
  });

  it("turns a bare remote-jobs phrase into the Remote work mode with no title words", () => {
    for (const q of ["remote jobs", "remote roles", "remote work", "Remote roles"]) {
      const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q }));
      expect(split.query).toMatchObject({ q: "", workMode: "remote" });
      expect(split.splitWorkMode).toBe("remote");
      expect(split.splitQuery).toBeUndefined();
      expect(split.query.location).toBeUndefined();
      expect(split.query).not.toHaveProperty("loc");
      expect(split.query).not.toHaveProperty("locDefault");
    }
  });

  it("keeps an explicit work mode or place, and lets remote win over the connection default", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs", workMode: "hybrid" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs", location: "India" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs", loc: "India" })).splitWorkMode).toBeUndefined();
    const defaulted = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs", location: "India", locDefault: "1" }));
    expect(defaulted.splitWorkMode).toBe("remote");
    expect(defaulted.splitQuery).toBeUndefined();
    expect(defaulted.query).toMatchObject({ q: "", workMode: "remote" });
    expect(defaulted.query.location).toBeUndefined();
    expect(defaulted.query).not.toHaveProperty("locDefault");
  });

  it("keeps remote data analyst (D-772), remote alone and splitLeadingRemote unchanged", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst" }))).toMatchObject({ splitQuery: "data analyst", splitWorkMode: "remote" });
    expect(splitLeadingRemote("remote jobs")).toBeNull();
    expect(splitLeadingRemote("remote roles")).toBeNull();
    expect(splitLeadingRemote("Remote roles")).toBeNull();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote" })).splitWorkMode).toBeUndefined();
  });
});

describe("placeOnlyJobQuery (SEARCH-jobs-in-place-query, D-795)", () => {
  it.each([
    ["jobs in bengaluru", "bengaluru", { place: "bengaluru", remote: false }],
    ["jobs bengaluru", "bengaluru", { place: "bengaluru", remote: false }],
    ["bengaluru jobs", "bengaluru", { place: "bengaluru", remote: false }],
    ["Bengaluru openings", "Bengaluru", { place: "Bengaluru", remote: false }],
    ["london vacancies", "london", { place: "london", remote: false }],
    ["careers in india", "india", { place: "india", remote: false }],
    ["roles in remote", "remote", { place: "remote", remote: true }],
    ["hiring in new york", "new york", { place: "new york", remote: false }],
    ["jobs in usa", "usa", { place: "usa", remote: false }],
    ["  jobs   in   Bengaluru  ", "Bengaluru", { place: "Bengaluru", remote: false }],
  ] as const)("reads %j with place %j as a place-only job query", (query, place, expected) => {
    expect(placeOnlyJobQuery(query, place)).toEqual(expected);
  });

  it.each([
    ["jobs in the uk", "uk", { place: "uk", remote: false }],
    ["jobs in the united states", "united states", { place: "united states", remote: false }],
    ["careers in the uk", "uk", { place: "uk", remote: false }],
    ["openings in the uk", "uk", { place: "uk", remote: false }],
    ["vacancies in the uk", "uk", { place: "uk", remote: false }],
    ["roles in the uk", "uk", { place: "uk", remote: false }],
    ["hiring in the uk", "uk", { place: "uk", remote: false }],
    ["jobs in the netherlands", "the netherlands", { place: "the netherlands", remote: false }],
    ["jobs in uk", "uk", { place: "uk", remote: false }],
    ["jobs in united states", "united states", { place: "united states", remote: false }],
  ] as const)("D-837: reads %j with place %j as a place-only job query", (query, place, expected) => {
    expect(placeOnlyJobQuery(query, place)).toEqual(expected);
  });

  it.each([
    ["jobs", null],
    ["jobs", ""],
    ["engineer in bengaluru", "bengaluru"],
    ["engineer in the uk", "uk"],
    ["remote in uk", "uk"],
    ["remote in united states", "united states"],
    ["remote in india", "india"],
    ["remote in sales", "sales"],
    ["stripe careers", null],
    ["jobs at stripe", "stripe"],
    ["", "bengaluru"],
    ["jobs in", "bengaluru"],
  ] as const)("leaves %j with place %j unchanged", (query, place) => {
    expect(placeOnlyJobQuery(query, place)).toBeNull();
  });

  it("finds the leading-place phrase before trailing job-search words", () => {
    expect(leadingPlaceCandidate("bengaluru jobs")).toBe("bengaluru");
    expect(leadingPlaceCandidate("new york openings")).toBe("new york");
    expect(leadingPlaceCandidate("jobs in bengaluru")).toBeNull();
    expect(leadingPlaceCandidate("jobs")).toBeNull();
  });

  it("accepts the additive splitPlaceOnly flag in the strict response, with splitLocation or splitWorkMode", () => {
    const base = { jobs: [], total: 0, facets: EMPTY_JOBS_RESULTS_FACETS, nextOffset: null };
    expect(jobsResultsResponseSchema.parse({ ...base, splitPlaceOnly: true, splitLocation: "bengaluru" })).toMatchObject({ splitPlaceOnly: true, splitLocation: "bengaluru" });
    expect(jobsResultsResponseSchema.parse({ ...base, splitPlaceOnly: true, splitWorkMode: "remote" })).toMatchObject({ splitPlaceOnly: true, splitWorkMode: "remote" });
    expect(jobsResultsResponseSchema.safeParse({ ...base, splitPlaceOnly: false }).success).toBe(false);
    expect(jobsResultsResponseSchema.safeParse({ ...base, splitPlaceOnly: true, splitLocation: "bengaluru", splitQuery: "jobs" }).success).toBe(false);
  });
});

describe("SEARCH-work-from-home-query (D-796): work-from-home phrases are the Remote work mode", () => {
  it.each([
    "work from home",
    "Work From Home",
    "wfh",
    "WFH",
    "work from anywhere",
    "work from home jobs",
    "wfh jobs",
    "remote work from home",
    "work from home remote",
  ])("reads %j as the bare Remote work mode", query => {
    expect(isRemoteJobsQuery(query)).toEqual({ location: "remote" });
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: query }));
    expect(split.query).toMatchObject({ q: "", workMode: "remote" });
    expect(split.splitWorkMode).toBe("remote");
    expect(split.splitQuery).toBeUndefined();
    expect(split.query.location).toBeUndefined();
    expect(split.query).not.toHaveProperty("loc");
    expect(split.query).not.toHaveProperty("locDefault");
  });

  it.each([
    ["work from home engineer", "engineer"],
    ["wfh engineer", "engineer"],
    ["work from home data analyst", "data analyst"],
    ["work from anywhere designer", "designer"],
    ["engineer work from home", "engineer"],
    ["remote work from home engineer", "engineer"],
    ["work from home jobs engineer", "engineer"],
  ] as const)("searches the role words of %j with the Remote work mode", (query, words) => {
    expect(isRemoteJobsQuery(query)).toBeNull();
    expect(splitLeadingRemote(query)).toEqual({ query: words, location: "remote" });
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: query }));
    expect(split.query).toMatchObject({ q: words, workMode: "remote" });
    expect(split.splitQuery).toBe(words);
    expect(split.splitWorkMode).toBe("remote");
  });

  it("keeps an explicit work mode or place, and lets the phrase win over the connection default", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "work from home", workMode: "hybrid" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "work from home", location: "India" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "work from home", loc: "India" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "wfh engineer", workMode: "hybrid" })).splitQuery).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "wfh engineer", location: "India" })).splitQuery).toBeUndefined();
    const defaulted = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "work from home", location: "India", locDefault: "1" }));
    expect(defaulted.splitWorkMode).toBe("remote");
    expect(defaulted.splitQuery).toBeUndefined();
    expect(defaulted.query).toMatchObject({ q: "", workMode: "remote" });
    expect(defaulted.query.location).toBeUndefined();
    expect(defaulted.query).not.toHaveProperty("locDefault");
  });

  it("leaves a query with no remote-work phrase and Remote roles unchanged", () => {
    expect(isRemoteJobsQuery("data analyst")).toBeNull();
    expect(isRemoteJobsQuery("software engineer")).toBeNull();
    expect(isRemoteJobsQuery("remote")).toBeNull();
    expect(isRemoteJobsQuery("remote data analyst")).toBeNull();
    expect(isRemoteJobsQuery("Remote roles")).toEqual({ location: "Remote" });
    expect(isRemoteJobsQuery("remote jobs")).toEqual({ location: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "Remote roles" }))).toMatchObject({ query: { q: "", workMode: "remote" }, splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst" }))).toMatchObject({ splitQuery: "data analyst", splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "data analyst" })).splitWorkMode).toBeUndefined();
  });
});

describe("JOBS-remote-in-place (D-798): a leading remote phrase followed by a place is the Remote work mode in that place", () => {
  it.each([
    ["remote in india", "india"],
    ["remote jobs in india", "india"],
    ["remote in bengaluru", "bengaluru"],
    ["remote in usa", "usa"],
    ["remote in london", "london"],
    ["remote in new york", "new york"],
    ["Remote in India", "India"],
  ] as const)("splits %j into the Remote work mode in %j with no title words", (q, place) => {
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q }));
    expect(split.query).toMatchObject({ q: "", workMode: "remote", location: place });
    expect(split.splitWorkMode).toBe("remote");
    expect(split.splitLocation).toBe(place);
    expect(split.splitQuery).toBeUndefined();
    expect(split.query).not.toHaveProperty("loc");
    expect(split.query).not.toHaveProperty("locDefault");
  });

  it.each([
    ["remote in the uk", "uk"],
    ["remote jobs in the uk", "uk"],
    ["remote in the united states", "united states"],
    ["remote jobs in the united states", "united states"],
  ] as const)("D-837: treats \"in the\" as one connector for %j, so the Remote work mode is in %j", (q, place) => {
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q }));
    expect(split.query).toMatchObject({ q: "", workMode: "remote", location: place });
    expect(split.splitWorkMode).toBe("remote");
    expect(split.splitLocation).toBe(place);
    expect(split.splitQuery).toBeUndefined();
    expect(split.query).not.toHaveProperty("loc");
    expect(split.query).not.toHaveProperty("locDefault");
  });

  it.each([
    ["remote in uk", "uk"],
    ["remote in united states", "united states"],
  ] as const)("D-837: keeps %j unchanged", (q, place) => {
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q }));
    expect(split.splitLocation).toBe(place);
    expect(split.splitQuery).toBeUndefined();
  });

  it("keeps remote engineer in india as today's D-772 split so the store's trailing-place split still applies", () => {
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote engineer in india" }));
    expect(split.query).toMatchObject({ q: "engineer in india", workMode: "remote" });
    expect(split.splitQuery).toBe("engineer in india");
    expect(split.splitWorkMode).toBe("remote");
    expect(split.splitLocation).toBeUndefined();
    expect(split.query.location).toBeUndefined();
  });

  it("keeps an explicit work mode or place, and lets the typed place win over the connection default", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote in india", workMode: "hybrid" })).splitLocation).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote in india", location: "India" })).splitLocation).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote in india", loc: "India" })).splitLocation).toBeUndefined();
    const defaulted = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote in india", location: "India", locDefault: "1" }));
    expect(defaulted.query).toMatchObject({ q: "", workMode: "remote", location: "india" });
    expect(defaulted.splitWorkMode).toBe("remote");
    expect(defaulted.splitLocation).toBe("india");
    expect(defaulted.query).not.toHaveProperty("locDefault");
  });

  it("leaves a query with no place unchanged (D-772, D-777, D-758)", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst" }))).toMatchObject({ splitQuery: "data analyst", splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst" })).splitLocation).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs" }))).toMatchObject({ splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs" })).splitLocation).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote in" }))).toMatchObject({ splitQuery: "in", splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote in" })).splitLocation).toBeUndefined();
  });

  it("reads a bare remote phrase (remote, remote jobs, remote work) and never a role query", () => {
    for (const q of ["remote", "remote jobs", "remote roles", "remote work", "Remote roles"]) expect(isBareRemotePhrase(q), q).toBe(true);
    for (const q of ["remote engineer", "remote data analyst", "remote engineer in india", "data analyst", "  "]) expect(isBareRemotePhrase(q), q).toBe(false);
  });
});

describe("SEARCH-work-mode-phrases (D-811): hybrid and onsite phrases are the Hybrid and On-site work modes", () => {
  it.each([
    ["hybrid jobs", "hybrid"],
    ["Hybrid Jobs", "hybrid"],
    ["hybrid roles", "hybrid"],
    ["hybrid work", "hybrid"],
    ["hybrid openings", "hybrid"],
    ["onsite jobs", "onsite"],
    ["on-site jobs", "onsite"],
    ["on site jobs", "onsite"],
    ["onsite roles", "onsite"],
    ["work from office", "onsite"],
    ["work from office jobs", "onsite"],
    ["in office jobs", "onsite"],
    ["in-office jobs", "onsite"],
  ] as const)("reads %j as the bare %s work mode", (q, mode) => {
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q }));
    expect(split.query).toMatchObject({ q: "", workMode: mode });
    expect(split.splitWorkMode).toBe(mode);
    expect(split.splitQuery).toBeUndefined();
    expect(split.query.location).toBeUndefined();
    expect(split.query).not.toHaveProperty("loc");
    expect(split.query).not.toHaveProperty("locDefault");
  });

  it.each([
    ["hybrid engineer", "engineer", "hybrid"],
    ["hybrid data analyst", "data analyst", "hybrid"],
    ["onsite engineer", "engineer", "onsite"],
    ["onsite data analyst", "data analyst", "onsite"],
    ["on-site engineer", "engineer", "onsite"],
    ["work from office engineer", "engineer", "onsite"],
    ["in office designer", "designer", "onsite"],
  ] as const)("searches the role words of %j with the %s work mode", (q, words, mode) => {
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q }));
    expect(split.query).toMatchObject({ q: words, workMode: mode });
    expect(split.splitQuery).toBe(words);
    expect(split.splitWorkMode).toBe(mode);
  });

  it("keeps an explicit work mode or place, and lets the phrase win over the connection default", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "hybrid jobs", workMode: "remote" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "hybrid jobs", location: "India" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "hybrid jobs", loc: "India" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "onsite engineer", workMode: "hybrid" })).splitQuery).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "onsite engineer", location: "India" })).splitQuery).toBeUndefined();
    const defaulted = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "hybrid jobs", location: "India", locDefault: "1" }));
    expect(defaulted.splitWorkMode).toBe("hybrid");
    expect(defaulted.query).toMatchObject({ q: "", workMode: "hybrid" });
    expect(defaulted.query.location).toBeUndefined();
    expect(defaulted.query).not.toHaveProperty("locDefault");
  });

  it("reads the D-798 place form for the new work modes", () => {
    const inIndia = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "hybrid jobs in india" }));
    expect(inIndia.query).toMatchObject({ q: "", workMode: "hybrid", location: "india" });
    expect(inIndia.splitWorkMode).toBe("hybrid");
    expect(inIndia.splitLocation).toBe("india");
    expect(inIndia.splitQuery).toBeUndefined();
    const onsite = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "onsite jobs in bengaluru" }));
    expect(onsite.query).toMatchObject({ q: "", workMode: "onsite", location: "bengaluru" });
    expect(onsite.splitWorkMode).toBe("onsite");
    expect(onsite.splitLocation).toBe("bengaluru");
    const notPlace = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "hybrid in sales" }));
    expect(notPlace.query).toMatchObject({ q: "", workMode: "hybrid", location: "sales" });
    expect(notPlace.splitWorkMode).toBe("hybrid");
    expect(notPlace.splitLocation).toBe("sales");
  });

  it("leaves single-word hybrid/onsite, remote phrases and plain queries unchanged", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "hybrid" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "onsite" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "on-site" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "on site" })).splitWorkMode).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs" }))).toMatchObject({ splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "work from home" }))).toMatchObject({ splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst" }))).toMatchObject({ splitQuery: "data analyst", splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "software engineer" })).splitWorkMode).toBeUndefined();
  });

  it("accepts splitWorkMode hybrid and onsite in the strict response", () => {
    const base = { jobs: [], total: 0, facets: EMPTY_JOBS_RESULTS_FACETS, nextOffset: null };
    expect(jobsResultsResponseSchema.parse({ ...base, splitWorkMode: "hybrid" }).splitWorkMode).toBe("hybrid");
    expect(jobsResultsResponseSchema.parse({ ...base, splitWorkMode: "onsite" }).splitWorkMode).toBe("onsite");
    expect(jobsResultsResponseSchema.safeParse({ ...base, splitWorkMode: "place" }).success).toBe(false);
  });
});

describe("D-770 inline place split", () => {
  it("accepts an optional splitLocation and stays strict", () => {
    const base = { jobs: [], total: 0, facets: EMPTY_JOBS_RESULTS_FACETS, nextOffset: null };
    expect(jobsResultsResponseSchema.parse({ ...base, splitQuery: "Engineer", splitLocation: "Bengaluru" }))
      .toMatchObject({ splitQuery: "Engineer", splitLocation: "Bengaluru" });
    expect(jobsResultsResponseSchema.parse(base).splitLocation).toBeUndefined();
    expect(jobsResultsResponseSchema.safeParse({ ...base, splitLocation: "" }).success).toBe(false);
    expect(jobsResultsQuerySchema.parse({ q: "Engineer in Bengaluru", locDefault: "1" }).locDefault).toBe("1");
  });
});

describe("splitEmploymentTypeQuery (SEARCH-employment-type-jobs-query, D-812)", () => {
  it.each([
    ["full time", "full_time"],
    ["Full Time", "full_time"],
    ["full-time", "full_time"],
    ["fulltime", "full_time"],
    ["FULLTIME", "full_time"],
    ["part time", "part_time"],
    ["part-time", "part_time"],
    ["parttime", "part_time"],
    ["contract", "contract"],
    ["temporary", "temporary"],
    ["temp", "temporary"],
    ["internship", "internship"],
    ["internships", "internship"],
  ] as const)("reads %j as the %s filter", (query, employmentType) => {
    expect(splitEmploymentTypeQuery(query)).toEqual({ employmentType });
  });

  it.each([
    ["full time jobs", "full_time"],
    ["full-time roles", "full_time"],
    ["part time jobs", "part_time"],
    ["part-time positions", "part_time"],
    ["contract jobs", "contract"],
    ["contract roles", "contract"],
    ["temporary work", "temporary"],
    ["internship jobs", "internship"],
    ["internships openings", "internship"],
  ] as const)("reads %j with one job-search word as the %s filter", (query, employmentType) => {
    expect(splitEmploymentTypeQuery(query)).toEqual({ employmentType });
  });

  it.each([
    "contract manager", "temporary assistant", "internship coordinator", "full time engineer",
    "software engineer full time", "engineer", "remote jobs", "work from home", "hybrid",
    "jobs", "careers", "full", "time", "part", "  ", "",
  ])("leaves %j as a title search", query => {
    expect(splitEmploymentTypeQuery(query)).toBeNull();
  });

  it("accepts the optional splitEmploymentType on the strict response and refuses an unknown value", () => {
    const base = { jobs: [], total: 0, facets: EMPTY_JOBS_RESULTS_FACETS, nextOffset: null };
    expect(jobsResultsResponseSchema.parse({ ...base, splitEmploymentType: "full_time" }))
      .toMatchObject({ splitEmploymentType: "full_time" });
    expect(jobsResultsResponseSchema.parse(base).splitEmploymentType).toBeUndefined();
    expect(jobsResultsResponseSchema.safeParse({ ...base, splitEmploymentType: "freelance" }).success).toBe(false);
  });
});

describe("SEARCH-remote-work-query (D-830): remote work phrases are the Remote work mode", () => {
  it.each([
    ["remote work engineer", { query: "engineer", location: "remote" }],
    ["remote work data analyst", { query: "data analyst", location: "remote" }],
    ["remote work software engineer", { query: "software engineer", location: "remote" }],
    ["work remote engineer", { query: "engineer", location: "remote" }],
    ["remote work jobs engineer", { query: "engineer", location: "remote" }],
    ["Remote Work Engineer", { query: "Engineer", location: "Remote" }],
    ["remote work in india", { query: "in india", location: "remote" }],
  ] as const)("splits %j with the Remote place", (query, expected) => {
    expect(splitLeadingRemote(query)).toEqual(expected);
  });

  it.each(["remote work", "remote work jobs", "remote work roles", "work remote", "work remote jobs", "remote work from home"])("leaves %j for the bare Remote phrase", query => {
    expect(splitLeadingRemote(query)).toBeNull();
  });

  it.each([
    ["remote work jobs", { location: "remote" }],
    ["remote work roles", { location: "remote" }],
    ["work remote jobs", { location: "remote" }],
    ["work remote", { location: "remote" }],
    ["remote work", { location: "remote" }],
    ["Remote work jobs", { location: "Remote" }],
  ] as const)("reads %j as the bare Remote work mode", (query, expected) => {
    expect(isRemoteJobsQuery(query)).toEqual(expected);
  });

  it.each(["remote work engineer", "remote work data analyst", "remote work software engineer", "work remote engineer", "remote work jobs engineer"])("leaves %j for the role split", query => {
    expect(isRemoteJobsQuery(query)).toBeNull();
  });

  it.each([
    ["remote work engineer", "engineer"],
    ["remote work data analyst", "data analyst"],
    ["remote work software engineer", "software engineer"],
    ["work remote engineer", "engineer"],
  ] as const)("turns %j into the Remote work mode with the role words %j", (query, words) => {
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: query }));
    expect(split.query).toMatchObject({ q: words, workMode: "remote" });
    expect(split.splitQuery).toBe(words);
    expect(split.splitWorkMode).toBe("remote");
    expect(split.query.location).toBeUndefined();
    expect(split.query).not.toHaveProperty("loc");
    expect(split.query).not.toHaveProperty("locDefault");
  });

  it.each(["remote work jobs", "remote work roles", "work remote jobs"])("turns %j into the bare Remote work mode with no title words", query => {
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: query }));
    expect(split.query).toMatchObject({ q: "", workMode: "remote" });
    expect(split.splitWorkMode).toBe("remote");
    expect(split.splitQuery).toBeUndefined();
    expect(split.query.location).toBeUndefined();
    expect(split.query).not.toHaveProperty("loc");
    expect(split.query).not.toHaveProperty("locDefault");
  });

  it.each([
    ["remote work in india", "india"],
    ["remote work jobs in india", "india"],
    ["work remote in india", "india"],
  ] as const)("reads %j as the Remote work mode in %j with no title words", (q, place) => {
    const split = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q }));
    expect(split.query).toMatchObject({ q: "", workMode: "remote", location: place });
    expect(split.splitWorkMode).toBe("remote");
    expect(split.splitLocation).toBe(place);
    expect(split.splitQuery).toBeUndefined();
  });

  it("keeps an explicit work mode or place, and lets the phrase win over the connection default", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote work engineer", workMode: "hybrid" })).splitQuery).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote work engineer", location: "India" })).splitQuery).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote work engineer", loc: "India" })).splitQuery).toBeUndefined();
    const defaulted = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote work engineer", location: "India", locDefault: "1" }));
    expect(defaulted.splitQuery).toBe("engineer");
    expect(defaulted.query).toMatchObject({ q: "engineer", workMode: "remote" });
    expect(defaulted.query.location).toBeUndefined();
    expect(defaulted.query).not.toHaveProperty("locDefault");
  });

  it("keeps remote work alone, remote engineer, remote data analyst, remote jobs and work from home unchanged", () => {
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote work" }))).toMatchObject({ query: { q: "", workMode: "remote" }, splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote work" })).splitQuery).toBeUndefined();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote engineer" }))).toMatchObject({ splitQuery: "engineer", splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote data analyst" }))).toMatchObject({ splitQuery: "data analyst", splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs" }))).toMatchObject({ query: { q: "", workMode: "remote" }, splitWorkMode: "remote" });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "work from home" }))).toMatchObject({ query: { q: "", workMode: "remote" }, splitWorkMode: "remote" });
  });

  it("reads remote work jobs and work remote jobs as bare remote phrases", () => {
    for (const q of ["remote work jobs", "remote work roles", "work remote jobs", "work remote"]) expect(isBareRemotePhrase(q), q).toBe(true);
    for (const q of ["remote work engineer", "remote work data analyst", "work remote engineer", "remote engineer"]) expect(isBareRemotePhrase(q), q).toBe(false);
  });
});

describe("SEARCH-remote-place-order (D-833): place-first remote phrase candidate", () => {
  it.each([
    ["bengaluru remote jobs", "bengaluru", ""],
    ["Bengaluru remote openings", "Bengaluru", ""],
    ["new york remote roles", "new york", ""],
    ["bengaluru remote engineer", "bengaluru", "engineer"],
    ["bengaluru remote data analyst", "bengaluru", "data analyst"],
    ["bengaluru remote jobs engineer", "bengaluru", "engineer"],
    ["bengaluru remote work engineer", "bengaluru", "engineer"],
    ["  bengaluru   remote   jobs  ", "bengaluru", ""],
  ] as const)("reads %j as place %j with remote words %j", (query, place, role) => {
    expect(placeFirstRemoteQuery(query)).toEqual({ place, query: role });
  });

  it.each([
    "remote jobs",
    "remote jobs in bengaluru",
    "remote engineer in bengaluru",
    "remote data analyst",
    "jobs in bengaluru",
    "bengaluru jobs",
    "engineer in bengaluru",
    "bengaluru remote",
    "bengaluru jobs remote",
    "in remote jobs",
    "remote in india",
    "remote",
  ])("leaves %j unchanged", query => {
    expect(placeFirstRemoteQuery(query)).toBeNull();
  });
});

describe("SEARCH-role-remote-place-query (D-957): role-before-remote phrase candidate", () => {
  it.each([
    ["engineer remote", "engineer"],
    ["engineer remote jobs", "engineer"],
    ["software engineer remote jobs", "software engineer"],
    ["data analyst remote", "data analyst"],
    ["engineer remote role", "engineer"],
    ["engineer jobs remote jobs", "engineer"],
    ["  software   engineer   remote   jobs  ", "software engineer"],
  ] as const)("reads %j as role %j in the Remote work mode", (query, role) => {
    expect(roleRemotePlaceQuery(query)).toEqual({ query: role });
  });

  it.each([
    "engineer",
    "remote",
    "remote jobs",
    "remote engineer",
    "remote engineer jobs",
    "remote engineer remote jobs",
    "jobs remote",
    "engineer remote work",
    "engineer in remote jobs",
    "work from home jobs",
    "bengaluru remote engineer jobs",
    "engineer in bengaluru",
  ])("leaves %j unchanged", query => {
    expect(roleRemotePlaceQuery(query)).toBeNull();
  });
});

describe("SEARCH-remote-in-place (D-957, CodeQL alert 315): the place in a trailing remote-in location", () => {
  it.each([
    ["remote in india", "india"],
    ["REMOTE IN New York", "New York"],
    ["remote  in india", "india"],
    ["remote in  bengaluru", "bengaluru"],
    ["remote\tin\u00a0pune", "pune"],
  ] as const)("reads %j as place %j", (location, place) => {
    expect(remoteInPlace(location)).toBe(place);
  });

  it.each([
    "remote in",
    "remote india",
    "remote injapan",
    "india",
    "remote in  ",
    "remote in india\n",
    "remote in in\ndia",
    "",
  ])("returns null for %j", location => {
    expect(remoteInPlace(location)).toBeNull();
  });

  it("stays linear on the alert's pathological whitespace run (CodeQL js/polynomial-redos alert 315)", () => {
    const startedAt = Date.now();
    expect(remoteInPlace(`remote in ${" ".repeat(20_000)}\n`)).toBeNull();
    expect(remoteInPlace(`remote in ${"  ".repeat(10_000)}`)).toBeNull();
    expect(Date.now() - startedAt).toBeLessThan(500);
  });
});

describe("SEARCH-in-place-remote-query (D-915): in-place remote phrase candidate", () => {
  it.each([
    ["jobs in india remote", "india", ""],
    ["engineer in india remote", "india", "engineer"],
    ["engineer in india remote jobs", "india", "engineer"],
    ["engineer in india remote work", "india", "engineer"],
    ["jobs in bengaluru remote", "bengaluru", ""],
    ["engineer in bengaluru remote", "bengaluru", "engineer"],
    ["software engineer in india remote", "india", "software engineer"],
    ["engineer in the united states remote", "united states", "engineer"],
    ["jobs in new york remote", "new york", ""],
    ["in india remote", "india", ""],
    ["  engineer   in   india   remote  ", "india", "engineer"],
  ] as const)("reads %j as place %j with remote words %j", (query, place, role) => {
    expect(inPlaceRemoteQuery(query)).toEqual({ place, query: role });
  });

  it.each([
    "remote jobs",
    "remote in india",
    "bengaluru remote jobs",
    "engineer remote jobs in india",
    "jobs in india",
    "engineer in india",
    "remote",
    "engineer in remote",
    "engineer in india hybrid jobs",
    "engineer in india remote hybrid",
  ])("leaves %j unchanged", query => {
    expect(inPlaceRemoteQuery(query)).toBeNull();
  });

  it("returns the same tokens for a long whitespace run inside the cap within the time budget", () => {
    const startedAt = Date.now();
    const insideCap = `engineer in ${"  ".repeat(60)}india remote`;
    expect(insideCap.length).toBeLessThanOrEqual(SEARCH_QUERY_MAX);
    expect(inPlaceRemoteQuery(insideCap)).toEqual({ place: "india", query: "engineer" });
    expect(inPlaceRemoteQuery(`remote in ${" ".repeat(40_000)}`)).toBeNull();
    expect(Date.now() - startedAt).toBeLessThan(500);
  });

  it("bounds the alert's whitespace run past SEARCH_QUERY_MAX (CodeQL js/polynomial-redos alert 315)", () => {
    const startedAt = Date.now();
    const pathological = `remote in ${"  ".repeat(200)}india remote`;
    expect(pathological.length).toBeGreaterThan(SEARCH_QUERY_MAX);
    expect(inPlaceRemoteQuery(pathological)).toBeNull();
    expect(Date.now() - startedAt).toBeLessThan(500);
  });

  it("has no quantified regex over the query string (CodeQL js/polynomial-redos alert 315)", () => {
    expect(inPlaceRemoteQuery.toString()).not.toMatch(/\\s[+*{]/);
  });
});

describe("SEARCH-work-mode-place-query (D-857): place-first hybrid and onsite phrase candidate", () => {
  it.each([
    ["bengaluru hybrid jobs", "bengaluru", "hybrid"],
    ["Bengaluru hybrid roles", "Bengaluru", "hybrid"],
    ["bengaluru hybrid openings", "bengaluru", "hybrid"],
    ["new york onsite roles", "new york", "onsite"],
    ["bengaluru on-site jobs", "bengaluru", "onsite"],
    ["bengaluru in office jobs", "bengaluru", "onsite"],
    ["  bengaluru   hybrid   jobs  ", "bengaluru", "hybrid"],
  ] as const)("reads %j as place %j in work mode %j", (query, place, mode) => {
    expect(placeFirstWorkModeQuery(query)).toEqual({ place, mode });
  });

  it.each([
    "hybrid jobs",
    "onsite jobs",
    "hybrid",
    "onsite",
    "hybrid engineer",
    "bengaluru hybrid engineer",
    "bengaluru onsite engineer",
    "hybrid jobs in bengaluru",
    "hybrid jobs bengaluru",
    "bengaluru hybrid",
    "in bengaluru hybrid jobs",
    "bengaluru remote jobs",
    "remote jobs in bengaluru",
    "jobs in bengaluru",
    "bengaluru jobs",
  ])("leaves %j unchanged", query => {
    expect(placeFirstWorkModeQuery(query)).toBeNull();
  });
});

describe("splitCareerStageQuery (SEARCH-career-stage-level-query, D-892)", () => {
  it.each([
    ["fresher", 2],
    ["freshers", 2],
    ["entry level", 2],
    ["entry-level", 2],
    ["entrylevel", 2],
    ["junior", 2],
    ["mid level", 4],
    ["mid-level", 4],
    ["midlevel", 4],
  ] as const)("reads %j as level %i with no title words", (query, level) => {
    expect(splitCareerStageQuery(query)).toEqual({ query: "", level });
  });

  it.each([
    ["fresher engineer", "engineer", 2],
    ["Fresher Software Engineer", "Software Engineer", 2],
    ["software engineer fresher", "software engineer", 2],
    ["entry level software engineer", "software engineer", 2],
    ["entry-level engineer", "engineer", 2],
    ["junior engineer", "engineer", 2],
    ["mid level engineer", "engineer", 4],
    ["mid-level engineer", "engineer", 4],
    ["fresher jobs", "", 2],
    ["entry level jobs", "", 2],
    ["mid level roles", "", 4],
    ["fresher engineer jobs", "engineer jobs", 2],
    ["fresher social work engineer", "social work engineer", 2],
  ] as const)("reads %j as query %j with level %i", (query, kept, level) => {
    expect(splitCareerStageQuery(query)).toEqual({ query: kept, level });
  });

  it.each([
    "entry", "entry clerk", "data entry", "grad", "new grad engineer", "graduate engineer",
    "mid", "mid engineer", "senior engineer", "intern", "internship", "jr engineer",
    "engineer", "remote jobs", "work from home", "hybrid", "jobs", "", "  ",
  ])("leaves %j as typed", query => {
    expect(splitCareerStageQuery(query)).toBeNull();
  });

  it("accepts the optional splitLevel on the strict response and refuses an unknown level", () => {
    const base = { jobs: [], total: 0, facets: EMPTY_JOBS_RESULTS_FACETS, nextOffset: null };
    expect(jobsResultsResponseSchema.parse({ ...base, splitLevel: 2 })).toMatchObject({ splitLevel: 2 });
    expect(jobsResultsResponseSchema.parse(base).splitLevel).toBeUndefined();
    expect(jobsResultsResponseSchema.safeParse({ ...base, splitLevel: 11 }).success).toBe(false);
    expect(jobsResultsResponseSchema.safeParse({ ...base, splitLevel: 0 }).success).toBe(false);
  });
});

describe("SEARCH-for-connector-query (D-964): a leading connector for after a remote phrase", () => {
  it.each([
    ["remote jobs for software engineer", "software engineer"],
    ["remote work for data analyst", "data analyst"],
    ["remote for software engineer", "software engineer"],
    ["remote jobs for stripe", "stripe"],
    ["remote jobs for Forbes", "Forbes"],
    ["remote work jobs for data analyst", "data analyst"],
    ["work remote for engineer", "engineer"],
    ["work from home for engineer", "engineer"],
    ["work from home jobs for engineer", "engineer"],
  ] as const)("reads %j as %j", (query, expected) => {
    expect(splitLeadingRemote(query)).toEqual({ query: expected, location: "remote" });
  });

  it.each([
    ["remote jobs", null],
    ["remote work jobs", null],
    ["for software engineer", null],
    ["remote jobs for", "for"],
    ["remote work for", "for"],
    ["remote for", "for"],
    ["remote software engineer", "software engineer"],
    ["remote jobs software engineer", "software engineer"],
    ["remote work engineer", "engineer"],
    ["remote work data analyst", "data analyst"],
    ["remote jobs Forbes", "Forbes"],
    ["work from home engineer", "engineer"],
  ] as const)("keeps %j unchanged", (query, expected) => {
    expect(splitLeadingRemote(query)).toEqual(expected === null ? null : { query: expected, location: "remote" });
  });

  it("splits the remote jobs connector query into the Remote work mode and the role", () => {
    const result = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs for software engineer" }));
    expect(result.query).toMatchObject({ q: "software engineer", workMode: "remote" });
    expect(result.query.location).toBeUndefined();
    expect(result.splitQuery).toBe("software engineer");
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBeUndefined();
    expect(isRemoteJobsQuery("remote jobs for software engineer")).toBeNull();
  });

  it.each([
    ["remote jobs for software engineer", "software engineer"],
    ["remote jobs for data analyst", "data analyst"],
    ["remote work for data analyst", "data analyst"],
  ] as const)("splits %j's title reading as %j", (query, expected) => {
    const result = splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: query }));
    expect(result.query.q).toBe(expected);
    expect(result.splitQuery).toBe(expected);
    expect(result.splitWorkMode).toBe("remote");
    expect(result.splitLocation).toBeUndefined();
  });

  it("keeps explicit work modes and chosen places typed", () => {
    const chosenMode = jobsResultsQuerySchema.parse({ q: "remote jobs for software engineer", workMode: "hybrid" });
    expect(splitLeadingRemoteQuery(chosenMode)).toEqual({ query: chosenMode });
    const chosenPlace = jobsResultsQuerySchema.parse({ q: "remote jobs for software engineer", location: "london" });
    expect(splitLeadingRemoteQuery(chosenPlace)).toEqual({ query: chosenPlace });
  });

  it("keeps the D-783 jobs-for control and leaves a query without for unchanged", () => {
    expect(stripJobSearchWord("jobs for software engineer")).toEqual({ query: "software engineer", words: ["jobs"] });
    expect(stripJobSearchWord("for software engineer")).toBeNull();
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "remote jobs software engineer" }))).toMatchObject({
      query: { q: "software engineer", workMode: "remote" },
      splitQuery: "software engineer",
      splitWorkMode: "remote",
    });
    expect(splitLeadingRemoteQuery(jobsResultsQuerySchema.parse({ q: "for software engineer" }))).toEqual({
      query: jobsResultsQuerySchema.parse({ q: "for software engineer" }),
    });
  });
});

describe("SEARCH-company-remote-role-query (D-971): company-first remote phrase candidate", () => {
  it.each([
    ["stripe remote software engineer", "stripe", "stripe software engineer"],
    ["stripe remote engineer", "stripe", "stripe engineer"],
    ["stripe remote product manager", "stripe", "stripe product manager"],
    ["Stripe Remote Engineer", "Stripe", "Stripe Engineer"],
    ["bank of america remote software engineer", "bank of america", "bank of america software engineer"],
    ["stripe remote work engineer", "stripe", "stripe engineer"],
    ["stripe remote jobs engineer", "stripe", "stripe engineer"],
    ["  stripe   remote   engineer ", "stripe", "stripe engineer"],
  ] as const)("reads %j as company %j with search %j", (query, company, text) => {
    expect(companyFirstRemoteQuery(query)).toEqual({ company, query: text });
  });

  it.each([
    "remote software engineer",
    "remote",
    "stripe remote",
    "stripe remote work",
    "stripe remote jobs",
    "stripe remote roles",
    "engineer remote",
    "in remote engineer",
    "jobs remote engineer",
    "stripe engineer remote",
    "remote software engineer at stripe",
  ])("leaves %j unchanged", query => {
    expect(companyFirstRemoteQuery(query)).toBeNull();
  });
});
