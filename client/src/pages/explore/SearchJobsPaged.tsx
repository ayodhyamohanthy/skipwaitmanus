import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { GoalButton, GoalErrorState, GoalNum, GoalSkeletonRows, useOnlineStatus } from "@/components/goal";
import { jobsResultsPageOffset, jobsResultsPagination } from "@shared/jobsResults";
import { wallJobAskHref } from "@shared/wallJobMarker";
import { useWallJobMarkers } from "@/lib/wallJobMarkers";
import { JobsResultsPagination } from "@/pages/jobs/JobsResultsPagination";
import { fetchJobsResultsPage } from "@/pages/jobs/jobsResultsClient";
import { JobList } from "./SearchJobList";

/**
 * #3396: the search box's first page is capped at 20 jobs, so a full page opens the whole list here with
 * numbered pages and Next. The same `/api/jobs/results` read as /jobs, ranked by relevance with the chosen
 * place first (D-441), 50 roles a page.
 */
export function SearchJobsPaged({ query, location, onOpenJobLink, fallback }: {
  query: string;
  location: string;
  onOpenJobLink(slug: string, url: string): void;
  /** The search box's first matches, kept visible while the full list loads or if it fails. */
  fallback?: ReactNode;
}) {
  const [, navigate] = useLocation();
  const online = useOnlineStatus();
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [query, location]);
  const results = useQuery({
    queryKey: ["explore-jobs-results", query, location, page],
    queryFn: ({ signal }) => fetchJobsResultsPage({
      q: query,
      location: undefined,
      industry: undefined,
      ...(location ? { loc: location } : {}),
      sort: "relevant",
      offset: jobsResultsPageOffset(page),
    }, signal),
    enabled: online,
    retry: false,
    staleTime: 60_000,
  });
  const data = results.data;
  const jobs = data?.jobs ?? [];
  const markers = useWallJobMarkers(jobs.map(job => job.applyUrl));
  const askFor = (slug: string, url: string) => {
    const opportunityId = markers.get(url);
    if (opportunityId !== undefined) { navigate(wallJobAskHref(opportunityId, url)); return; }
    onOpenJobLink(slug, url);
  };
  const firstPage = page === 1;
  if (!online && !data) return <>{firstPage ? fallback : null}<p role="status" className="mt-4 text-g-meta text-g-ink-2">You’re offline. Connect to load all matching jobs and pages.</p></>;
  if (results.isPending) return <>{firstPage ? fallback : null}{firstPage
    ? <p role="status" className="mt-4 text-g-meta text-g-ink-2">Loading all matching jobs…</p>
    : <div role="status" aria-label="Loading job results"><GoalSkeletonRows density="queue" count={5} className="mt-5" /></div>}</>;
  if (results.isError && !data) return <>{firstPage ? fallback : null}<GoalErrorState className="px-0" title="We couldn’t load the full job list." body={firstPage ? "Your first matches are still here. Try again to see pages and more jobs." : "Your search is kept. Try again to load this page."} retry={{ label: "Try again", onClick: () => { void results.refetch(); } }} /></>;
  if (!data) return null;
  if (data.jobs.length === 0) return <p className="mt-4 text-g-meta text-g-ink-2">No jobs match this search.</p>;
  return (
    <>
      <p role="status" className="my-4 text-g-meta text-g-ink-2"><GoalNum>{data.total.toLocaleString()}</GoalNum> {data.total === 1 ? "job matches" : "jobs match"} this search.</p>
      {results.isError ? <p role="alert" className="mb-3 text-g-meta text-g-ink-2">We couldn’t load that page. Your loaded results are still here. <GoalButton variant="ghost" flush onClick={() => { void results.refetch(); }}>Try again</GoalButton></p> : null}
      <JobList jobs={jobs} label="Matching jobs" heading markers={markers} onOpenJobLink={askFor} />
      <JobsResultsPagination
        pagination={jobsResultsPagination(page, data.total)}
        filters={{ q: query, location: location || undefined, industry: undefined }}
        selectedId={null}
        disabled={!online}
        onGo={setPage}
        linkMode="buttons"
      />
    </>
  );
}
