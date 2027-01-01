import { useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import type { JobLevel } from "@shared/jobCatalog";
import type { SearchJobHit } from "@shared/search";
import { jobsResultsPageOffset, jobsResultsPageSchema, jobsResultsPagination, type JobsResultsEmploymentType } from "@shared/jobsResults";
import { wallJobAskHref } from "@shared/wallJobMarker";
import { useWallJobMarkers } from "@/lib/wallJobMarkers";
import { JobsResultsPagination } from "@/pages/jobs/JobsResultsPagination";
import { fetchJobsResultsPage } from "@/pages/jobs/jobsResultsClient";
import { cityEmptyNotice, JobList, ListUpdatedLine, LocatedJobs } from "./SearchJobList";

/** The 1-based page from the address; absent or invalid values start at page 1 (D-612, D-720). */
export function readExplorePage(search: string): number {
  const raw = new URLSearchParams(search).get("page");
  if (raw === null) return 1;
  const parsed = jobsResultsPageSchema.safeParse(raw);
  return parsed.success ? parsed.data : 1;
}

/** Keeps page=<n> on /explore: push on a page change so Back returns to it, replace on a clamp (D-720). */
function writeExplorePage(page: number, replace = false): void {
  if (typeof window === "undefined" || window.location.pathname !== "/explore") return;
  const url = new URL(window.location.href);
  if (page > 1) url.searchParams.set("page", String(page));
  else url.searchParams.delete("page");
  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next === current) return;
  if (replace) window.history.replaceState(window.history.state, "", next);
  else window.history.pushState(window.history.state, "", next);
}

/**
 * #3396: the search box's first page is capped at 20 jobs, so a full page opens the whole list here with
 * numbered pages and Next. The same `/api/jobs/results` read as /jobs, ranked by relevance with the chosen
 * place first (D-441), 50 roles a page. D-720: the page lives in the address as page=<n> like /jobs.
 */
export function SearchJobsPaged({ query, location, cityEmpty, workMode, employmentType, level, onOpenJobLink, fallback }: {
  query: string;
  location: string;
  /** Only a successful search with a server verdict of none supplies this line. */
  cityEmpty?: string;
  /** D-811/D-813: the work mode a phrase set; absent for a plain search. */
  workMode?: "remote" | "hybrid" | "onsite";
  /** D-812: the employment-type filter a bare employment-type phrase ("full-time") set; kept on every page. */
  employmentType?: JobsResultsEmploymentType;
  /** D-892: the job-level filter a career-stage phrase ("fresher engineer") set; kept on every page. */
  level?: JobLevel;
  onOpenJobLink(slug: string, url: string, job?: SearchJobHit): void;
  /** The search box's first matches, kept visible while the full list loads or if it fails. */
  fallback?: ReactNode;
}) {
  const [, navigate] = useLocation();
  const online = useOnlineStatus();
  const [page, setPage] = useState(() => readExplorePage(typeof window !== "undefined" ? window.location.search : ""));
  const previousSearch = useRef({ query, location, workMode, employmentType, level });
  useEffect(() => {
    const onPopState = () => setPage(readExplorePage(window.location.search));
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  useEffect(() => {
    if (previousSearch.current.query === query && previousSearch.current.location === location && previousSearch.current.workMode === workMode && previousSearch.current.employmentType === employmentType && previousSearch.current.level === level) return;
    previousSearch.current = { query, location, workMode, employmentType, level };
    setPage(1);
    writeExplorePage(1, true);
  }, [query, location, workMode, employmentType, level]);
  const results = useQuery({
    queryKey: ["explore-jobs-results", query, location, workMode ?? "", employmentType ?? "", level ?? "", page],
    queryFn: ({ signal }) => fetchJobsResultsPage({
      q: query,
      explore: "1",
      location: undefined,
      industry: undefined,
      ...(location ? { loc: location } : {}),
      ...(workMode ? { workMode } : {}),
      ...(employmentType ? { employmentType } : {}),
      ...(level ? { level } : {}),
      sort: "relevant",
      offset: jobsResultsPageOffset(page),
    }, signal),
    enabled: online,
    retry: false,
    staleTime: 60_000,
  });
  const data = results.data;
  const lastPage = data ? jobsResultsPagination(page, data.total).lastPage : null;
  useEffect(() => {
    if (data && lastPage !== null && page > lastPage) {
      setPage(lastPage);
      writeExplorePage(lastPage, true);
    }
  }, [data, lastPage, page]);
  const jobs = data?.jobs ?? [];
  const markers = useWallJobMarkers(jobs.map(job => job.applyUrl));
  const askFor = (slug: string, url: string, job?: SearchJobHit) => {
    const opportunityId = markers.get(url);
    if (opportunityId !== undefined) { navigate(wallJobAskHref(opportunityId, url)); return; }
    // A row that carries its job widens the call; a resolved posting keeps the exact
    // two-argument call every other caller and test pins.
    if (job) onOpenJobLink(slug, url, job);
    else onOpenJobLink(slug, url);
  };
  const firstPage = page === 1;
  if (!online && !data) return <>{firstPage ? fallback : null}<p role="status" className="mt-4 text-g-meta text-g-ink-2">You’re offline. Connect to load all matching jobs and pages.</p></>;
  if (results.isPending) return <>{firstPage ? fallback : null}{firstPage
    ? <p role="status" className="mt-4 text-g-meta text-g-ink-2">Loading all matching jobs…</p>
    : <div role="status" aria-label="Loading job results"><GoalSkeletonRows density="queue" count={5} className="mt-5" /></div>}</>;
  if (results.isError && !data) return <>{firstPage ? fallback : null}<GoalErrorState className="px-0" title="We couldn’t load the full job list." body={firstPage ? "Your first matches are still here. Try again to see pages and more jobs." : "Your search is kept. Try again to load this page."} retry={{ label: "Try again", onClick: () => { void results.refetch(); } }} /></>;
  if (!data) return null;
  if (lastPage !== null && page > lastPage) return <div role="status" aria-label="Loading job results"><GoalSkeletonRows density="queue" count={5} className="mt-5" /></div>;
  const notice = cityEmptyNotice(cityEmpty, jobs, data.locationTotal);
  if (jobs.length === 0) return notice ?? <p className="mt-4 text-g-meta text-g-ink-2">No jobs match this search.</p>;
  // D-441/D-728: with a location, the server's locationTotal and per-job locationMatch keep the
  // "in <place>" / "in other locations" split and make the count truthful. An older API without
  // locationTotal keeps the single list rather than claiming no job matches the place.
  const locationTotal = location ? data.locationTotal : undefined;
  const located = locationTotal !== undefined;
  return (
    <>
      <p role="status" className="my-4 text-g-meta text-g-ink-2">
        {located && locationTotal > 0 ? <><GoalNum>{locationTotal.toLocaleString()}</GoalNum> in {location} · </> : null}
        <GoalNum>{data.total.toLocaleString()}</GoalNum> {located ? "across all locations" : data.total === 1 ? "job matches this search." : "jobs match this search."}
      </p>
      <ListUpdatedLine updatedAt={data.updatedAt} className="mb-3 text-g-meta text-g-ink-3" />
      {results.isError ? <p role="alert" className="mb-3 text-g-meta text-g-ink-2">We couldn’t load that page. Your loaded results are still here. <GoalButton variant="ghost" flush onClick={() => { void results.refetch(); }}>Try again</GoalButton></p> : null}
      {notice}
      {located
        ? <LocatedJobs jobs={jobs} label="Matching jobs" location={location} locationTotal={data.locationTotal} markers={markers} onOpenJobLink={askFor} />
        : <JobList jobs={jobs} label="Matching jobs" heading markers={markers} onOpenJobLink={askFor} />}
      <JobsResultsPagination
        pagination={jobsResultsPagination(page, data.total)}
        filters={{ q: query, location: undefined, loc: location || undefined, industry: undefined, ...(workMode ? { workMode } : {}), ...(employmentType ? { employmentType } : {}) }}
        selectedId={null}
        disabled={!online}
        onGo={next => { setPage(next); writeExplorePage(next); }}
        linkMode="buttons"
      />
    </>
  );
}
