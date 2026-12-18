import { describe, expect, it } from "vitest";
import { JOB_FUNCTIONS } from "./jobFunctions";
import { JOB_LEVEL_LABELS } from "./jobLevel";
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
