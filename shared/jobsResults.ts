// SEARCH-jobs-results-page (D-432): shared boundary for read-only GET /api/jobs/results.
// This is a catalog projection, never a crawler, request creator or billing path.
import { z } from "zod";
import { companySlugSchema } from "./companies";
import { catalogJobSchema, JOB_CATALOG_PAGE_SIZE, jobLevelSchema, workModeSchema } from "./jobCatalog";
import { jobFunctionSchema } from "./jobFunctions";
import { SEARCH_QUERY_MAX, searchJobHitSchema } from "./search";

/** Both route and UI read this source switch; off means 404 and the existing /jobs UI. */
export const JOBS_RESULTS_V2 = true;
export const JOBS_RESULTS_PAGE_SIZE = JOB_CATALOG_PAGE_SIZE;
/** Bounds a requested SQL offset, NOT the catalog, total or facet aggregation. */
export const JOBS_RESULTS_MAX_OFFSET = 1_000_000;
/** Maximum selected companies in one multi-select filter query (JOBS-filters-company-sort, D-503). */
export const JOBS_RESULTS_MAX_COMPANIES = 25;

/** Rolling UTC windows of 1, 7 and 30 days; null dates match no posted window. */
export const JOBS_RESULTS_POSTED = { day: 1, week: 7, month: 30 } as const;
export const jobsResultsPostedSchema = z.enum(["day", "week", "month"]);
export type JobsResultsPosted = z.infer<typeof jobsResultsPostedSchema>;

/** Sort order on /jobs (JOBS-filters-company-sort, D-503): newest is today's default; relevant ranks title matches first. */
export const jobsResultsSortSchema = z.enum(["newest", "relevant"]);
export type JobsResultsSort = z.infer<typeof jobsResultsSortSchema>;

/**
 * A job post's age from the board's own date, in the visitor's language (D-611).
 * Null when the board states no date or an unreadable one; never estimates or invents one.
 */
export function jobsResultsPostingAge(
  publishedAt: string | null | undefined,
  now: Date = new Date(),
  locale?: string,
): string | null {
  if (!publishedAt) return null;
  const posted = Date.parse(publishedAt);
  const current = now.getTime();
  if (!Number.isFinite(posted) || !Number.isFinite(current)) return null;
  const days = Math.max(0, Math.floor((current - posted) / 86_400_000));
  let relative: Intl.RelativeTimeFormat;
  try {
    relative = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  } catch {
    relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  }
  if (days < 7) return relative.format(-days, "day");
  if (days < 30) return relative.format(-Math.floor(days / 7), "week");
  if (days < 365) return relative.format(-Math.floor(days / 30), "month");
  return relative.format(-Math.floor(days / 365), "year");
}

/** Employment type (JOBS-filters-more, D-501): only the type the posting itself states; unstated or unknown never matches. */
export const JOBS_RESULTS_EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "temporary", "internship"] as const;
export const jobsResultsEmploymentTypeSchema = z.enum(JOBS_RESULTS_EMPLOYMENT_TYPES);
export type JobsResultsEmploymentType = z.infer<typeof jobsResultsEmploymentTypeSchema>;

/** "posted" keeps only jobs whose posting states a salary amount; never an estimate (JOBS-filters-more). */
export const jobsResultsPostedSalaryFilterSchema = z.enum(["posted"]);
export type JobsResultsPostedSalaryFilter = z.infer<typeof jobsResultsPostedSalaryFilterSchema>;

/** "verified" keeps jobs at a company with the existing present referrer-presence verdict (JOBS-filters-more). */
export const jobsResultsReferrerFilterSchema = z.enum(["verified"]);
export type JobsResultsReferrerFilter = z.infer<typeof jobsResultsReferrerFilterSchema>;

export const jobsResultsSalaryPeriodSchema = z.enum(["year", "month", "day", "hour"]);
/** Posted salary exactly as the posting states it: never estimated, converted or invented. */
export const jobsResultsPostedSalarySchema = z.strictObject({
  min: z.number().int().nonnegative().max(2_147_483_647).nullable(),
  max: z.number().int().nonnegative().max(2_147_483_647).nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  period: jobsResultsSalaryPeriodSchema.nullable(),
}).refine(value => value.min !== null || value.max !== null, "A posted salary states at least one amount");
export type JobsResultsPostedSalary = z.infer<typeof jobsResultsPostedSalarySchema>;

const countSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const offsetSchema = countSchema.max(JOBS_RESULTS_MAX_OFFSET);
const levelKeySchema = z.string().regex(/^(?:[1-9]|10)$/);
const industrySchema = z.string().min(1).max(80);

const companyFilterInputSchema = z.union([
  z.string().max(1_500),
  z.array(z.string().max(48)).max(JOBS_RESULTS_MAX_COMPANIES),
]).transform((raw, ctx) => {
  const parts = (Array.isArray(raw) ? raw : raw.split(","))
    .map(part => part.trim())
    .filter(part => part.length > 0);
  if (parts.length === 0) return undefined;
  const unique = Array.from(new Set(parts));
  if (unique.length > JOBS_RESULTS_MAX_COMPANIES) {
    ctx.addIssue({ code: "custom", message: `Select at most ${JOBS_RESULTS_MAX_COMPANIES} companies` });
    return z.NEVER;
  }
  for (const slug of unique) {
    if (!companySlugSchema.safeParse(slug).success) {
      ctx.addIssue({ code: "custom", message: "Invalid company slug" });
      return z.NEVER;
    }
  }
  return unique;
});

/** Accept decimal HTTP strings or already-numeric values, never broad coercion. */
export const jobsResultsQuerySchema = z.strictObject({
  q: z.string().trim().max(SEARCH_QUERY_MAX).default(""),
  location: z.string().trim().max(200).optional().transform(value => value || undefined),
  company: companyFilterInputSchema.optional(),
  workMode: workModeSchema.optional(),
  level: z.union([jobLevelSchema, levelKeySchema.transform(Number).pipe(jobLevelSchema)]).optional(),
  function: jobFunctionSchema.optional(),
  posted: jobsResultsPostedSchema.optional(),
  employmentType: jobsResultsEmploymentTypeSchema.optional(),
  postedSalary: jobsResultsPostedSalaryFilterSchema.optional(),
  referrer: jobsResultsReferrerFilterSchema.optional(),
  industry: z.string().trim().max(80).optional().transform(value => value || undefined),
  sort: jobsResultsSortSchema.optional(),
  offset: z.union([
    offsetSchema,
    z.string().regex(/^(?:0|[1-9]\d{0,6})$/).transform(Number).pipe(offsetSchema),
  ]).default(0),
});
export type JobsResultsQuery = z.infer<typeof jobsResultsQuerySchema>;
export type JobsResultsFilters = Omit<JobsResultsQuery, "offset">;

const applyUrlSchema = z.string().max(2_048).url().refine(value => {
  try {
    const url = new URL(value);
    return value === value.trim() && (url.protocol === "https:" || url.protocol === "http:")
      && !url.username && !url.password;
  } catch {
    return false;
  }
}, "Expected an HTTP(S) careers link without credentials");

/** Stored 400-character snippet only: no full-description, availability or private referrer fields. */
export const jobsResultsJobSchema = catalogJobSchema.omit({
  companyId: true, sourceId: true, externalId: true, rawLocation: true,
}).extend({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  companySlug: searchJobHitSchema.shape.companySlug,
  companyName: searchJobHitSchema.shape.companyName,
  referrerPresence: searchJobHitSchema.shape.referrerPresence,
  locations: catalogJobSchema.shape.locations.max(20).transform(values => Array.from(new Set(values))),
  jobFunction: jobFunctionSchema.nullable(),
  applyUrl: applyUrlSchema,
  /** Stated by the posting itself; null/absent when it states none (JOBS-filters-more, D-501). */
  employmentType: jobsResultsEmploymentTypeSchema.nullable().optional(),
  postedSalary: jobsResultsPostedSalarySchema.nullable().optional(),
}).strict();
export type JobsResultsJob = z.infer<typeof jobsResultsJobSchema>;

/**
 * Disjunctive facets: count q + every active filter EXCEPT that dimension's own filter.
 * Read the FULL eligible open catalog, never /api/search's 20 hits or 200 candidates,
 * and aggregate before pagination. A job contributes once per distinct location.
 * Posted counts overlap (day is inside week is inside month); unknown dates are excluded.
 * Sparse counts may exceed the filtered total; none are referrer or availability counts.
 */
export const jobsResultsCompanyFacetSchema = z.strictObject({
  slug: companySlugSchema,
  name: searchJobHitSchema.shape.companyName,
  count: countSchema,
});
export type JobsResultsCompanyFacet = z.infer<typeof jobsResultsCompanyFacetSchema>;

export const jobsResultsFacetsSchema = z.strictObject({
  locations: z.record(z.string().min(1).max(120), countSchema),
  companies: z.array(jobsResultsCompanyFacetSchema).optional(),
  workModes: z.partialRecord(workModeSchema, countSchema),
  levels: z.record(levelKeySchema, countSchema),
  functions: z.partialRecord(jobFunctionSchema, countSchema),
  posted: z.partialRecord(jobsResultsPostedSchema, countSchema),
  // Added by JOBS-filters-more (D-501); optional so an older recorded response or client still parses.
  employmentTypes: z.partialRecord(jobsResultsEmploymentTypeSchema, countSchema).optional(),
  postedSalary: z.partialRecord(jobsResultsPostedSalaryFilterSchema, countSchema).optional(),
  referrer: z.partialRecord(jobsResultsReferrerFilterSchema, countSchema).optional(),
  industries: z.record(industrySchema, countSchema).optional(),
});
export type JobsResultsFacets = z.infer<typeof jobsResultsFacetsSchema>;
export const EMPTY_JOBS_RESULTS_FACETS: JobsResultsFacets = {
  locations: {}, companies: [], workModes: {}, levels: {}, functions: {}, posted: {},
  employmentTypes: {}, postedSalary: {}, referrer: {}, industries: {},
};

/**
 * Full filtered total, then one page ordered publishedAt DESC NULL LAST, id DESC.
 * nextOffset = requested offset + page length when more matches exist and the offset
 * remains within JOBS_RESULTS_MAX_OFFSET; otherwise null. No universal-search cap.
 * Facets and total use the same eligible catalog snapshot, not this response's page.
 */
export const jobsResultsResponseSchema = z.strictObject({
  jobs: z.array(jobsResultsJobSchema).max(JOBS_RESULTS_PAGE_SIZE),
  total: countSchema,
  facets: jobsResultsFacetsSchema,
  nextOffset: offsetSchema.refine(value => value > 0).nullable(),
}).superRefine((value, ctx) => {
  if (value.jobs.length > value.total) {
    ctx.addIssue({ code: "custom", path: ["total"], message: "Total includes every job on this page" });
  }
  if (value.nextOffset !== null && (value.jobs.length !== JOBS_RESULTS_PAGE_SIZE
    || value.nextOffset < value.jobs.length || value.nextOffset >= value.total)) {
    ctx.addIssue({ code: "custom", path: ["nextOffset"], message: "A next offset follows a full page and stays inside the matches" });
  }
});
export type JobsResultsResponse = z.infer<typeof jobsResultsResponseSchema>;
