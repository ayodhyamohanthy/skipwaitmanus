// SEARCH-worldwide-company-jobs (D-423): the open jobs of a worldwide (discovered, not-in-directory)
// company, read from its own public, keyless careers board. Packet docs/plans/SEARCH-worldwide-gaps.md.
//
// A board counts as the company's only with evidence from the board itself: its own company name, or
// its own website on the company's official domain. A board that cannot prove it is the company's is
// never shown, so a seeker never sees another company's jobs under this name (never invent a job).
// Every job the board lists is held (up to DISCOVERED_JOBS_MAX) and served a page at a time, with
// LinkedIn-style filters: keyword, date posted, location, work mode, experience level, job function.
import { z } from "zod";
import { discoveredCompanySchema } from "./companies";
import { workModeSchema } from "./jobCatalog";

/**
 * One in-code switch (the D-193 pattern): both sides read this binding. While false the route answers
 * 404 and the find page renders exactly as before. Only the release flips it.
 */
export const DISCOVERED_JOBS_ENABLED = true;

/** Jobs per page, newest first; "Load more jobs" reads the next page until every match is shown. */
export const DISCOVERED_JOBS_PAGE_SIZE = 50;
/** Jobs held per company: every job on nearly every board; a larger board links to its careers site for the rest. */
export const DISCOVERED_JOBS_MAX = 2_000;
/** Lookups one client may make per minute (pages and filter changes are served from the held list). */
export const DISCOVERED_JOBS_RATE_LIMIT = 30;
/** Options per filter facet, most jobs first. */
export const DISCOVERED_JOBS_FACET_MAX = 100;

// SmartRecruiters is not read: its API's robots.txt disallows every crawler but one (Nov 30 2026).
// D-1108: smartrecruiters is read through its own adapter (server/jobSources/smartRecruiters.ts), so the
// discovery lane can probe it the same way it probes a career board.
export const DISCOVERED_JOB_PROVIDERS = ["greenhouse", "ashby", "lever", "workable", "personio", "bamboohr", "rippling", "teamtailor", "recruitee", "schema", "smartrecruiters"] as const;
export type DiscoveredJobProvider = (typeof DISCOVERED_JOB_PROVIDERS)[number];

/** LinkedIn's "Date posted" choices, in days. */
export const DISCOVERED_JOBS_POSTED = { day: 1, week: 7, month: 30 } as const;
export type DiscoveredJobsPosted = keyof typeof DISCOVERED_JOBS_POSTED;

/** A public web link with no embedded credentials: the only kind of link the card renders. */
const webLinkSchema = z.string().max(2_000).url().refine(value => {
  const url = new URL(value);
  return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password;
}, "Expected a public web link");

export const discoveredCompanyRefSchema = discoveredCompanySchema.pick({ name: true, domain: true });
export type DiscoveredCompanyRef = z.infer<typeof discoveredCompanyRefSchema>;

const filterText = (max: number) => z.string().trim().max(max).optional().transform(value => value || undefined);
/** The route's query: the company, the filters, and where the page starts. */
export const discoveredJobsQuerySchema = discoveredCompanyRefSchema.extend({
  q: filterText(100),
  location: filterText(200),
  workMode: workModeSchema.optional(),
  level: z.string().regex(/^(?:[1-9]|10)$/).transform(Number).optional(),
  function: filterText(60),
  posted: z.enum(["day", "week", "month"]).optional(),
  offset: z.string().regex(/^\d{1,5}$/).transform(Number).refine(value => value < DISCOVERED_JOBS_MAX, "Past the held jobs").optional(),
}).strict();
export type DiscoveredJobsQuery = z.infer<typeof discoveredJobsQuerySchema>;
export type DiscoveredJobsFilters = Omit<DiscoveredJobsQuery, "name" | "domain" | "offset">;

export const discoveredJobSchema = z.strictObject({
  id: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(300),
  locations: z.array(z.string().min(1).max(200)).max(20),
  workMode: workModeSchema,
  department: z.string().max(200).nullable(),
  /** 1-10, the catalog's own classifier (assignJobLevel), so both job lists read alike. */
  level: z.number().int().min(1).max(10),
  jobFunction: z.string().max(60).nullable(),
  applyUrl: webLinkSchema,
  publishedAt: z.string().datetime().nullable(),
});
export type DiscoveredJob = z.infer<typeof discoveredJobSchema>;

const countsSchema = z.record(z.string().max(200), z.number().int().positive());
/** Filter options with their job counts over the whole held list, so an option never vanishes mid-filter. */
export const discoveredJobsFacetsSchema = z.strictObject({
  locations: countsSchema,
  workModes: countsSchema,
  levels: countsSchema,
  functions: countsSchema,
});
export type DiscoveredJobsFacets = z.infer<typeof discoveredJobsFacetsSchema>;
export const EMPTY_DISCOVERED_FACETS: DiscoveredJobsFacets = { locations: {}, workModes: {}, levels: {}, functions: {} };

/**
 * listed: a board that proved it is the company's answered (its job list may be empty).
 * none: every board we can read answered, and none of them is the company's.
 * degraded: a board failed or a limit applied, so a board may exist; never cached as "none".
 */
export const discoveredJobsStateSchema = z.enum(["listed", "none", "degraded"]);
export type DiscoveredJobsState = z.infer<typeof discoveredJobsStateSchema>;

export const discoveredJobsResponseSchema = z.strictObject({
  state: discoveredJobsStateSchema,
  company: discoveredCompanyRefSchema,
  source: z.strictObject({ provider: z.enum(DISCOVERED_JOB_PROVIDERS), boardUrl: webLinkSchema }).nullable(),
  /** One page of the jobs that match the filters, starting at offset. */
  jobs: z.array(discoveredJobSchema).max(DISCOVERED_JOBS_PAGE_SIZE),
  offset: z.number().int().nonnegative(),
  /** Where the next page starts; null on the last page. */
  nextOffset: z.number().int().positive().nullable(),
  /** Held jobs matching the filters. */
  matched: z.number().int().nonnegative(),
  /** Every job the board lists; above DISCOVERED_JOBS_MAX the rest are on the careers board itself. */
  total: z.number().int().nonnegative(),
  facets: discoveredJobsFacetsSchema,
  checkedAt: z.string().datetime(),
}).superRefine((value, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if (value.state === "listed" && !value.source) issue("A listed answer names its board");
  if (value.state !== "listed" && (value.source || value.jobs.length > 0 || value.total > 0 || value.matched > 0 || value.nextOffset !== null)) {
    issue("Only a listed answer carries a board or jobs");
  }
  if (value.offset + value.jobs.length > value.matched || value.matched > value.total) issue("Counts must nest: page <= matched <= total");
  if (value.nextOffset !== null && (value.nextOffset !== value.offset + value.jobs.length || value.nextOffset >= value.matched)) {
    issue("The next page starts after this one, inside the matches");
  }
});
export type DiscoveredJobsResponse = z.infer<typeof discoveredJobsResponseSchema>;
