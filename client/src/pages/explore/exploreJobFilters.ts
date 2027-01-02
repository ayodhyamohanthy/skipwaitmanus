// EXPLORE-filters: the filter row on /explore, kept as pure functions so the URL it builds can be
// tested without a DOM.
//
// Why this is a row and not the full panel: /jobs already owns the filter panel
// (client/src/pages/jobs/JobsResultsFilters.tsx) with facet counts from the results aggregate. On
// /explore there is no aggregate yet - the person has not searched - so a panel there would need a
// facets request of its own, which is exactly the extra round trip the combined-aggregates work just
// removed. So /explore carries the choice and /jobs renders it: the values travel in the /jobs URL
// through the same `buildJobsResultsSearch` the rest of the app uses, and the counts appear on /jobs
// from the one aggregate that already exists.
//
// Salary rule, from the row: a posting that does not state a salary filters as absent, never as zero
// and never as a guess. `postedSalary` only means "this posting states one" - it carries no number,
// so nothing here can invent a band.
import { buildJobsResultsSearch, jobsResultsQuerySchema, type JobsResultsFilters } from "@shared/jobsResults";

/** The filters this row offers. Seniority, date posted, remote type and stated salary, plus the
 *  employment type the records already carry. Company size is deliberately absent: `companies` in
 *  drizzle/schema.ts has no headcount column, so a size filter would have to be invented. */
export const EXPLORE_JOB_FILTER_KEYS = ["level", "posted", "workMode", "postedSalary", "employmentType"] as const;
export type ExploreJobFilterKey = (typeof EXPLORE_JOB_FILTER_KEYS)[number];
export type ExploreJobFilters = Pick<JobsResultsFilters, ExploreJobFilterKey>;

export const EMPTY_EXPLORE_JOB_FILTERS: ExploreJobFilters = {};

/**
 * Apply one native control's value. Every value goes through the shared URL boundary
 * (`jobsResultsQuerySchema`), so an out-of-range level or an unknown work mode is dropped rather
 * than sent: the same rule /jobs applies to its own panel.
 */
export function setExploreJobFilter(current: ExploreJobFilters, key: ExploreJobFilterKey, value: string | boolean): ExploreJobFilters {
  const raw: unknown = typeof value === "boolean" ? (value ? "posted" : undefined) : value === "" ? undefined : value;
  const candidate: Record<string, unknown> = { ...current };
  if (raw === undefined) delete candidate[key];
  else candidate[key] = raw;
  const parsed = jobsResultsQuerySchema.safeParse({ q: "", ...candidate });
  if (!parsed.success) return current;
  const next: Record<string, unknown> = {};
  for (const filterKey of EXPLORE_JOB_FILTER_KEYS) {
    const parsedValue = parsed.data[filterKey];
    if (parsedValue !== undefined) next[filterKey] = parsedValue;
  }
  return next as ExploreJobFilters;
}

/** How many filters the person has set, for the row's own label. */
export function activeExploreFilterCount(filters: ExploreJobFilters): number {
  return EXPLORE_JOB_FILTER_KEYS.filter(key => filters[key] !== undefined).length;
}

/**
 * The destination of the search commit: the typed words, the place, and whatever the row has set,
 * in the one URL shape /jobs already parses. No new endpoint, no new request.
 */
export function exploreJobsHref(query: string, location: string, filters: ExploreJobFilters): string {
  // `parse` returns the parsed query itself, not a { data } envelope - that envelope belongs to `safeParse`. Reading
  // `.data` off it yielded undefined and every URL this function built came out as a bare "/jobs".
  const parsed = jobsResultsQuerySchema.parse({ q: query, loc: location, ...filters });
  const { offset: _offset, ...rest } = parsed;
  return `/jobs${buildJobsResultsSearch(rest as JobsResultsFilters)}`;
}
