// SEARCH-worldwide-company-jobs (D-423): a worldwide (discovered) company's open jobs, careers-page
// style, under the find page's search once the seeker picks the company. Every job on the company's
// own public board, 50 at a time ("Load more jobs"), with LinkedIn-style filters: keyword, date
// posted, location, remote/hybrid/on-site, experience level and job function. Each job links to the
// company's careers site and, while DISCOVERED_REQUEST_ENABLED, can start a waiting request with its link (D-439);
// the presence label is honest (D-360 (5), D-439). Mounted only while
// DISCOVERED_JOBS_ENABLED is true. Never an invented job: no verified board says so plainly.
import { useEffect, useId, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { DISCOVERED_REQUEST_ENABLED, type DiscoveredCompany } from "@shared/companies";
import { referrerPresenceLabel } from "@shared/referrerPresenceCopy";
import { saveAskPrefill } from "@/lib/askPrefill";
import { saveDiscoveryHandoff } from "./discoveryHandoff";
import { possessive } from "./jobLinkPrefill";
import { discoveredJobsResponseSchema, DISCOVERED_JOBS_MAX, type DiscoveredJob, type DiscoveredJobsResponse } from "@shared/discoveredJobs";
import { JOB_LEVEL_LABELS, type JobLevel } from "@shared/jobLevel";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalField } from "@/components/goal/GoalField";
import { GoalJobTitleLink } from "@/components/goal/GoalJobTitleLink";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalSearchInput } from "@/components/goal/GoalSearchInput";
import { GoalSkeletonRows } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { readApiJson } from "@/lib/apiResponse";
import { trackClarityEvent } from "@/lib/clarity";
import { formatDay } from "@/lib/displayPrefs";
import { CareersPageLinkView, useCareersSite } from "./CareersPageLink";

export type DiscoveredJobsFilterState = { q: string; posted: string; location: string; workMode: string; level: string; function: string };
const NO_FILTERS: DiscoveredJobsFilterState = { q: "", posted: "", location: "", workMode: "", level: "", function: "" };
const JOBS_ERROR = "We couldn’t load jobs from the careers board. Try again.";
const KEYWORD_DEBOUNCE_MS = 300;
const PROVIDER_LABELS = { greenhouse: "Greenhouse", ashby: "Ashby", lever: "Lever", workable: "Workable", personio: "Personio", bamboohr: "BambooHR", rippling: "Rippling", teamtailor: "Teamtailor", recruitee: "Recruitee", smartrecruiters: "SmartRecruiters", schema: "structured-data" } as const;
const WORK_MODE_LABELS: Record<string, string> = { remote: "Remote", hybrid: "Hybrid", onsite: "On-site" };
const POSTED_LABELS: [string, string][] = [["day", "Past 24 hours"], ["week", "Past week"], ["month", "Past month"]];
const SELECT_CLASS = "h-(--g-control-h) w-full min-w-0 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink max-gdesk:h-12";
const TEXT_LINK = "text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

/** "Berlin · Hybrid · Senior · Tech": the work mode is left out when a location already says it ("Remote"). */
function jobMeta(job: DiscoveredJob): string {
  const mode = WORK_MODE_LABELS[job.workMode];
  const saysMode = mode && job.locations.some(place => place.toLowerCase() === mode.toLowerCase());
  return [job.locations.join(" · ") || "Location not stated", saysMode ? null : mode, levelLabel(job.level), job.department].filter(Boolean).join(" · ");
}

const isJobLevel = (value: number): value is JobLevel => Number.isInteger(value) && value >= 1 && value <= 10;
const levelLabel = (value: number) => (isJobLevel(value) ? JOB_LEVEL_LABELS[value] : null);

export async function fetchDiscoveredJobs(company: Pick<DiscoveredCompany, "name" | "domain">, filters: DiscoveredJobsFilterState, offset: number, signal?: AbortSignal): Promise<DiscoveredJobsResponse> {
  const params = new URLSearchParams({ name: company.name, domain: company.domain });
  for (const [key, value] of Object.entries(filters)) if (value.trim()) params.set(key, value.trim());
  if (offset > 0) params.set("offset", String(offset));
  const response = await fetch(`/api/discovered-companies/jobs?${params.toString()}`, { credentials: "same-origin", signal });
  const payload = await readApiJson(response, JOBS_ERROR);
  const parsed = discoveredJobsResponseSchema.safeParse(payload);
  if (!response.ok || !parsed.success) throw new Error(JOBS_ERROR);
  return parsed.data;
}

function useDiscoveredJobs(company: Pick<DiscoveredCompany, "name" | "domain">, filters: DiscoveredJobsFilterState, online: boolean) {
  return useInfiniteQuery({
    queryKey: ["discovered-jobs", company.domain, company.name, filters],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => fetchDiscoveredJobs(company, filters, pageParam, signal),
    getNextPageParam: page => page.nextOffset ?? undefined,
    // Keep the menus while a new filter loads; placeholder jobs are never shown as its result.
    placeholderData: keepPreviousData,
    enabled: online,
    staleTime: 60_000,
    retry: false,
  });
}

function Select({ id, label, value, onChange, options }: { id: string; label: string; value: string; onChange(value: string): void; options: [string, string][] }) {
  return (
    <GoalField label={label} htmlFor={id}>
      <select id={id} className={SELECT_CLASS} value={value} onChange={event => onChange(event.target.value)}>
        {options.map(([optionValue, text]) => <option key={optionValue} value={optionValue}>{text}</option>)}
      </select>
    </GoalField>
  );
}

const withCounts = (counts: Record<string, number> | undefined, all: string, label: (key: string) => string | null = key => key): [string, string][] =>
  [["", all], ...Object.entries(counts ?? {}).flatMap(([key, count]): [string, string][] => { const text = label(key); return text ? [[key, `${text} (${count})`]] : []; })];

type DiscoveredCompanyJobsProps = {
  company: Pick<DiscoveredCompany, "name" | "domain">;
  initialContent?: ReactNode;
  embedded?: boolean;
};

export function DiscoveredCompanyJobs(props: DiscoveredCompanyJobsProps) {
  return <DiscoveredCompanyJobsContent key={`${props.company.domain}|${props.company.name}`} {...props} />;
}

function DiscoveredCompanyJobsContent({ company, initialContent, embedded = false }: DiscoveredCompanyJobsProps) {
  const id = useId();
  const online = useOnlineStatus();
  const [keyword, setKeyword] = useState("");
  const [filters, setFilters] = useState(NO_FILTERS);
  useEffect(() => {
    const timer = window.setTimeout(() => setFilters(current => (current.q === keyword ? current : { ...current, q: keyword })), KEYWORD_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [keyword]);
  const query = useDiscoveredJobs(company, filters, online);
  const first = query.data?.pages[0];
  const jobs = useMemo(() => (query.isPlaceholderData ? [] : query.data?.pages.flatMap(page => page.jobs) ?? []), [query.data, query.isPlaceholderData]);
  const listed = first?.state === "listed";
  // D-432 (1): the official careers page, asked once the jobs lookup (which checks the site) has answered.
  const careersUrl = useCareersSite(company, Boolean(first)).data?.careersUrl ?? null;
  // Never a second link to the board the jobs already name.
  const careersLink = careersUrl && careersUrl !== first?.source?.boardUrl ? careersUrl : null;
  const hasFilters = Object.values(filters).some(Boolean) || keyword !== "";
  const [viewed, setViewed] = useState(false);

  useEffect(() => {
    if (!viewed && listed && !query.isPlaceholderData && jobs.length > 0) { setViewed(true); trackClarityEvent("journey_discovered_jobs_viewed"); }
  }, [viewed, listed, jobs.length, query.isPlaceholderData]);

  const change = (key: keyof DiscoveredJobsFilterState, value: string) => { setFilters(current => ({ ...current, [key]: value })); trackClarityEvent("journey_discovered_jobs_filtered"); };
  const clear = () => { setKeyword(""); setFilters(NO_FILTERS); trackClarityEvent("journey_discovered_jobs_filtered"); };
  const websiteUrl = `https://${company.domain}`;
  const [, navigate] = useLocation();
  const [storageError, setStorageError] = useState(false);
  // D-439: every listed job can start a waiting request for this company, with the job's link filled in.
  const askForJob = (job: DiscoveredJob) => {
    const saved = saveAskPrefill({ companySlug: null, targetRoleUrl: job.applyUrl, note: "", discoveredCompany: { name: company.name, domain: company.domain } });
    setStorageError(!saved);
    if (!saved) return;
    trackClarityEvent("journey_job_picked");
    navigate("/ask");
  };
  const askForCompany = () => {
    saveDiscoveryHandoff({ name: company.name, domain: company.domain });
    navigate("/ask");
  };

  // The two ways forward when no job list can be shown (the none and the degraded answers).
  const websiteLink = <p className="mt-1"><a href={websiteUrl} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}>Visit {company.domain}<span className="sr-only"> (opens in a new tab)</span></a></p>;
  const requestReferral = DISCOVERED_REQUEST_ENABLED ? <div className="mt-2"><GoalButton variant="outline" onClick={askForCompany}>Request a referral at {company.name}</GoalButton></div> : null;

  // Parent owns identity/freshness. A successful ordinary result supersedes the snapshot,
  // including no readable board or zero jobs; never revive it on a later failed refresh.
  const fallback = !hasFilters && (!first || first.state === "degraded") ? initialContent : undefined;
  let body;
  if (!online && !first) {
    body = <><p role="status" className="mt-4 text-g-meta text-g-ink-2">You’re offline. {fallback ? "Showing the source-checked jobs already loaded below." : `Connect to load ${company.name}’s jobs.`}</p>{fallback}</>;
  } else if (query.isPending || (query.isPlaceholderData && listed)) {
    body = fallback ?? <div role="status" aria-label={`Loading ${company.name} jobs`}><GoalSkeletonRows density="company" count={3} className="mt-4 px-0" /></div>;
  } else if (query.isError && !query.isFetchNextPageError) {
    body = <><div role="alert" className="mt-4">
      <p className="text-g-meta text-g-ink-2">{fallback ? `We couldn’t refresh ${company.name}’s jobs. The source-checked jobs below are still current.` : `We couldn’t load ${company.name}’s jobs.`}</p>
      <GoalButton variant="ghost" flush className="mt-1" busy={query.isFetching} busyLabel="Trying again…" disabledReason={!online ? "Go online to try again" : undefined} onClick={() => { void query.refetch(); }}>Try again</GoalButton>
    </div>{fallback}</>;
  } else if (first?.state === "degraded") {
    // D-500: a lookup we could not finish is not a dead end either. The retry stays; the company's own site (when
    // the careers page is not already offered above) and the referral request sit beside it.
    body = <><div className="mt-4 text-g-meta text-g-ink-2">
      <div role="status">
        <p>{fallback ? `We couldn’t refresh ${company.name}’s careers board just now. The source-checked jobs below are still current.` : `We couldn’t reach ${company.name}’s careers board just now, so we can’t say yet which jobs it lists.`}</p>
        <GoalButton variant="ghost" flush className="mt-1" busy={query.isFetching} busyLabel="Trying again…" disabledReason={!online ? "Go online to try again" : undefined} onClick={() => { void query.refetch(); }}>Try again</GoalButton>
      </div>
      {careersLink ? null : websiteLink}
      {requestReferral}
    </div>{fallback}</>;
  } else if (first?.state === "none") {
    body = <div className="mt-4 text-g-meta text-g-ink-2">
      <p>We can’t read {possessive(company.name)} job list yet.</p>
      <p className="mt-1">No listed jobs we can read yet for {company.name}. Its jobs may be on its own careers site.</p>
      {careersLink ? <CareersPageLinkView companyName={company.name} careersUrl={careersLink} className="mt-1" /> : websiteLink}
      {requestReferral}
    </div>;
  } else if (first && first.total === 0) {
    body = <p className="mt-4 text-g-meta text-g-ink-2">{company.name}’s careers board lists no open jobs right now.</p>;
  } else if (first && jobs.length === 0) {
    // "Clear filters" sits right above with the filters, so the empty state does not repeat it.
    body = <p className="mt-4 text-g-meta text-g-ink-2">No jobs match these filters.</p>;
  } else if (first) {
    const last = query.data?.pages[query.data.pages.length - 1];
    const beyondHeld = first.total > DISCOVERED_JOBS_MAX && !query.hasNextPage;
    body = <>
      {!online ? <p role="status" className="mt-4 text-g-meta text-g-ink-3">You’re offline. Showing the jobs already loaded.</p> : null}
      <p data-testid="discovered-jobs-count" className="mt-4 text-g-meta text-g-ink-3">Showing <GoalNum className="text-g-ink-2">{jobs.length}</GoalNum> of <GoalNum className="text-g-ink-2">{last?.matched ?? first.matched}</GoalNum> {hasFilters ? "matching jobs" : "jobs"}</p>
      <ul aria-label={`Jobs at ${company.name}`} className="mt-2 divide-y divide-g-hairline border-t border-g-hairline">
        {jobs.map(job => <li key={job.id} className="flex gap-4 py-4 max-gdesk:flex-col max-gdesk:gap-3">
          <div className="min-w-0 flex-1">
            <h3 className="break-words text-g-label text-g-ink"><GoalJobTitleLink title={job.title} companyName={company.name} applyUrl={job.applyUrl} /></h3>
            <p className="mt-1 break-words text-g-meta text-g-ink-3">{jobMeta(job)}</p>
            {!embedded ? <p className="mt-2 inline-flex items-center gap-2 text-g-meta text-g-ink-2"><span aria-hidden="true" className="size-(--g-dot) shrink-0 rounded-full bg-current" />{referrerPresenceLabel("none", company.name)}</p> : null}
            {job.publishedAt ? <p className="mt-1 text-g-meta text-g-ink-3">Posted <GoalNum>{formatDay(job.publishedAt)}</GoalNum></p> : null}
          </div>
          <div className="flex shrink-0 flex-col items-start gap-1 gdesk:items-end">
            {DISCOVERED_REQUEST_ENABLED ? <GoalButton variant="outline" aria-label={embedded ? `Request a referral for ${job.title}` : undefined} onClick={() => askForJob(job)}>Ask for a referral</GoalButton> : null}
          </div>
        </li>)}
      </ul>
      {query.isFetchNextPageError ? <p role="alert" className="mt-3 text-g-meta text-g-ink-2">We couldn’t load more jobs. The jobs above are still here.</p> : null}
      {query.hasNextPage ? <GoalButton variant="outline" className="mt-3" busy={query.isFetchingNextPage} busyLabel="Loading more…" disabledReason={!online ? "Go online to load more jobs" : undefined} onClick={() => { void query.fetchNextPage(); }}>{query.isFetchNextPageError ? "Try loading more again" : "Load more jobs"}</GoalButton> : null}
      {beyondHeld && first.source ? <p className="mt-3 text-g-meta text-g-ink-3">This board lists <GoalNum>{first.total}</GoalNum> jobs; the newest <GoalNum>{DISCOVERED_JOBS_MAX}</GoalNum> are here. <a href={first.source.boardUrl} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>See every job on the careers board</a>.</p> : null}
    </>;
  }

  const facets = first?.facets;
  return (
    <section aria-label={`Jobs at ${company.name}`} data-testid="discovered-company-jobs" className="mt-6">
      {!embedded ? <h2 className="text-g-heading text-g-ink">Jobs at {company.name}</h2> : null}
      {listed && first?.source ? <p className="mt-1 text-g-meta text-g-ink-3">
        <GoalNum className="text-g-ink-2">{first.total}</GoalNum> open {first.total === 1 ? "job" : "jobs"} on {company.name}’s public {PROVIDER_LABELS[first.source.provider]} careers board. You apply on the company’s own site.{" "}
        <a href={first.source.boardUrl} target="_blank" rel="noopener noreferrer" className={TEXT_LINK}>Open the careers board<span className="sr-only"> (opens in a new tab)</span></a>
        {embedded && first.checkedAt ? <> · Checked <GoalNum>{formatDay(first.checkedAt)}</GoalNum></> : null}
      </p> : null}
      {first?.state !== "none" ? <CareersPageLinkView companyName={company.name} careersUrl={careersLink} className="mt-1" /> : null}
      {listed && first && first.total > 0 ? <div className="mt-4 grid min-w-0 gap-3">
        <GoalSearchInput label={`Search jobs at ${company.name}`} placeholder="Title or team…" value={keyword} onChange={value => { setKeyword(value); trackClarityEvent("journey_discovered_jobs_filtered"); }} />
        <div className="grid min-w-0 gap-3 gdesk:grid-cols-3">
          <Select id={`${id}-posted`} label="Date posted" value={filters.posted} onChange={value => change("posted", value)} options={[["", "Any time"], ...POSTED_LABELS]} />
          <Select id={`${id}-location`} label="Location" value={filters.location} onChange={value => change("location", value)} options={withCounts(facets?.locations, "All locations")} />
          <Select id={`${id}-mode`} label="On-site or remote" value={filters.workMode} onChange={value => change("workMode", value)} options={withCounts(facets?.workModes, "Any", key => WORK_MODE_LABELS[key] ?? null)} />
          <Select id={`${id}-level`} label="Experience level" value={filters.level} onChange={value => change("level", value)} options={withCounts(facets?.levels, "All levels", key => levelLabel(Number(key)))} />
          <Select id={`${id}-function`} label="Job function" value={filters.function} onChange={value => change("function", value)} options={withCounts(facets?.functions, "All functions")} />
        </div>
        {hasFilters ? <GoalButton variant="ghost" flush className="justify-self-start" onClick={clear}>Clear filters</GoalButton> : null}
      </div> : null}
      {storageError ? <p role="alert" className="mt-3 text-g-meta text-g-ink-2">We couldn’t save your company and role for the request. Allow session storage in your browser and try again. Nothing was sent.</p> : null}
      <div aria-live="polite">{body}</div>
    </section>
  );
}
