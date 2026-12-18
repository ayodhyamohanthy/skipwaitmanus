// SEARCH-worldwide-company-jobs (D-423): one page of a worldwide company's held jobs, after the
// LinkedIn-style filters (keyword, date posted, location, work mode, experience level, job
// function), with the facet counts the filter menus show. Pure: no request, no clock of its own.
import {
  DISCOVERED_JOBS_FACET_MAX,
  DISCOVERED_JOBS_PAGE_SIZE,
  DISCOVERED_JOBS_POSTED,
  type DiscoveredJob,
  type DiscoveredJobsFacets,
  type DiscoveredJobsFilters,
} from "../shared/discoveredJobs";
import { jobPlaceFacets } from "./jobPlaceFacets";
import type { JobPlaceResolver } from "./jobPlaces";

const DAY_MS = 24 * 60 * 60 * 1000;
const fold = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export function matchesFilters(job: DiscoveredJob, filters: DiscoveredJobsFilters, nowMs: number, places: JobPlaceResolver): boolean {
  if (filters.q && !fold(`${job.title} ${job.department ?? ""}`).includes(fold(filters.q))) return false;
  if (filters.location && !places.matcher(filters.location)(job.locations, job.workMode)) return false;
  if (filters.workMode && job.workMode !== filters.workMode) return false;
  if (filters.level !== undefined && job.level !== filters.level) return false;
  if (filters.function && job.jobFunction !== filters.function) return false;
  if (filters.posted) {
    const posted = job.publishedAt ? Date.parse(job.publishedAt) : Number.NaN;
    // A job with no date never matches a date filter: it is not claimed as recent.
    if (Number.isNaN(posted) || nowMs - posted > DISCOVERED_JOBS_POSTED[filters.posted] * DAY_MS) return false;
  }
  return true;
}

function topCounts(values: string[]): Record<string, number> {
  const counts = new Map<string, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return Object.fromEntries(Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, DISCOVERED_JOBS_FACET_MAX));
}

/** Facets over every held job, so an option never vanishes while another filter is set.
 * Location options group by place the way `/jobs` and listed company pages do, counted as its filter matches. */
export function facetsOf(jobs: DiscoveredJob[], places: JobPlaceResolver): DiscoveredJobsFacets {
  const locations = jobPlaceFacets(jobs.map(job => ({ locations: job.locations, workMode: job.workMode, count: 1 })), places);
  return {
    locations: Object.fromEntries(Object.entries(locations).slice(0, DISCOVERED_JOBS_FACET_MAX)),
    workModes: topCounts(jobs.map(job => job.workMode).filter(mode => mode !== "unknown")),
    levels: topCounts(jobs.map(job => String(job.level))),
    functions: topCounts(jobs.flatMap(job => (job.jobFunction ? [job.jobFunction] : []))),
  };
}

export function pageOf(jobs: DiscoveredJob[], filters: DiscoveredJobsFilters, offset: number, nowMs: number, places: JobPlaceResolver) {
  const matches = jobs.filter(job => matchesFilters(job, filters, nowMs, places));
  const start = Math.min(offset, matches.length);
  const page = matches.slice(start, start + DISCOVERED_JOBS_PAGE_SIZE);
  const end = start + page.length;
  return { jobs: page, offset: start, nextOffset: end < matches.length ? end : null, matched: matches.length };
}
