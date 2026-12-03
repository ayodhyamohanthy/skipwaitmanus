// SEARCH-jobs-results-page (D-432): shared boundary for read-only GET /api/jobs/results.
// This is a catalog projection, never a crawler, request creator or billing path.
import { z } from "zod";
import { catalogJobSchema, JOB_CATALOG_PAGE_SIZE, jobLevelSchema, workModeSchema } from "./jobCatalog";
import { jobFunctionSchema } from "./jobFunctions";
import { SEARCH_QUERY_MAX, searchJobHitSchema } from "./search";

/** Both route and UI read this source switch; off means 404 and the existing /jobs UI. */
export const JOBS_RESULTS_V2 = false;
export const JOBS_RESULTS_PAGE_SIZE = JOB_CATALOG_PAGE_SIZE;
/** Bounds a requested SQL offset, NOT the catalog, total or facet aggregation. */
export const JOBS_RESULTS_MAX_OFFSET = 1_000_000;

/** Rolling UTC windows of 1, 7 and 30 days; null dates match no posted window. */
export const JOBS_RESULTS_POSTED = { day: 1, week: 7, month: 30 } as const;
export const jobsResultsPostedSchema = z.enum(["day", "week", "month"]);
export type JobsResultsPosted = z.infer<typeof jobsResultsPostedSchema>;

const countSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const offsetSchema = countSchema.max(JOBS_RESULTS_MAX_OFFSET);
const levelKeySchema = z.string().regex(/^(?:[1-9]|10)$/);

/** Accept decimal HTTP strings or already-numeric values, never broad coercion. */
export const jobsResultsQuerySchema = z.strictObject({
  q: z.string().trim().max(SEARCH_QUERY_MAX).default(""),
  location: z.string().trim().max(200).optional().transform(value => value || undefined),
  workMode: workModeSchema.optional(),
  level: z.union([jobLevelSchema, levelKeySchema.transform(Number).pipe(jobLevelSchema)]).optional(),
  function: jobFunctionSchema.optional(),
  posted: jobsResultsPostedSchema.optional(),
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
}).strict();
export type JobsResultsJob = z.infer<typeof jobsResultsJobSchema>;

/**
 * Disjunctive facets: count q + every active filter EXCEPT that dimension's own filter.
 * Read the FULL eligible open catalog, never /api/search's 20 hits or 200 candidates,
 * and aggregate before pagination. A job contributes once per distinct location.
 * Posted counts overlap (day is inside week is inside month); unknown dates are excluded.
 * Sparse counts may exceed the filtered total; none are referrer or availability counts.
 */
export const jobsResultsFacetsSchema = z.strictObject({
  locations: z.record(z.string().min(1).max(120), countSchema),
  workModes: z.partialRecord(workModeSchema, countSchema),
  levels: z.record(levelKeySchema, countSchema),
  functions: z.partialRecord(jobFunctionSchema, countSchema),
  posted: z.partialRecord(jobsResultsPostedSchema, countSchema),
});
export type JobsResultsFacets = z.infer<typeof jobsResultsFacetsSchema>;
export const EMPTY_JOBS_RESULTS_FACETS: JobsResultsFacets = {
  locations: {}, workModes: {}, levels: {}, functions: {}, posted: {},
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
