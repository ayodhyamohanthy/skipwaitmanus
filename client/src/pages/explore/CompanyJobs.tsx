import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link } from "wouter";
import type { PublicCompany } from "@shared/companies";
import type { CatalogJob, CompanyJobsResponse } from "@shared/jobCatalog";
import { isPlaceholderLocation } from "@shared/jobLocation";
import { JOB_LEVEL_LABELS } from "@shared/jobLevel";
import type { JobLevel } from "@shared/jobLevel";
import { ROW_NOTHING_SPENT_LINE } from "@shared/moneyCopy";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalJobTitleLink } from "@/components/goal/GoalJobTitleLink";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalSkeletonRows } from "@/components/goal/GoalStates";
import { useOnlineStatus } from "@/components/goal/useOnlineStatus";
import { trackClarityEvent } from "@/lib/clarity";
import { formatDay, formatDayTime } from "@/lib/displayPrefs";
import { CompanyPresence } from "./CompanyPresence";
import { useDefaultedPreferredLocationState } from "@/lib/useLocationDefault";
import { useCompanyJobs } from "./companyJobsApi";
import type { CompanyJobsFilters } from "./companyJobsApi";
import { useQuery } from "@tanstack/react-query";
import { companyOpportunityKeys, fetchCompanyOpportunities } from "@/lib/companyOpportunities";
import { useInViewOnce } from "@/lib/useInViewOnce";
import type { PublicOpportunityPost } from "@shared/companyOpportunities";
import { WALL_JOB_MARKER_TEXT, matchWallJobPost } from "@shared/wallJobMarker";

import type { CompanySeoDocument, CompanySeoJob } from "@shared/companySeo";
import { MeanwhileCompanies } from "./MeanwhileCompanies";
import { WarmFirstSection } from "@/components/warm-first/WarmFirstSection";
export interface CompanyJobsProps {
  company: Pick<PublicCompany, "slug" | "name" | "referrerPresence">;
  onPickJob?: (job: CatalogJob, post?: PublicOpportunityPost) => void;
  onPasteJobLink?: () => void;
  bootstrap?: CompanySeoDocument;
  onPickPublicJob?: (job: CompanySeoJob, post?: PublicOpportunityPost) => void;
  /** FIRSTVISIT-company-before-you-ask-cls: the jobs area's height is decided once the first list has landed - or once
   *  its read has failed, or answered empty. A block below this area waits for that, so it never paints above a list
   *  that is about to arrive. A failure and an empty list both count as settled: the block must render either way. */
  onSettled?: () => void;
}
/**
 * COMPANY-seo-stale-copy (owner, 27 Dec 2026): what a copy we hold says when the last check found nothing. It is not
 * the same fact as a source we could not read, and it must not imply we failed to look, so it is its own sentence and
 * it is written once here rather than in each branch that can render it.
 */
const STALE_EMPTY_LINE = "Our last check found no open roles on their careers site.";
// JOBS-refused-copy (owner, 28 Dec 2026): a source we are refused, or one the catalog has retired, is not a board we
// read and found empty - we do not read it at all. The page says that plainly, keeps the ask (a reader there still
// wants a referral) and points at the employer's own site, which the careers link below already offers. The reason is
// never named: whose terms say what is our business, not the reader's.
const refusedLine = (name: string) => `We don’t list ${name}’s openings. You can still ask for a referral, and their own careers site has the roles.`;

const EMPTY_FILTERS: CompanyJobsFilters = { location: "", level: "", function: "" };
const SELECT_CLASS = "h-(--g-control-h) w-full min-w-0 rounded-g-control border border-g-control-edge bg-g-surface px-3 text-g-body text-g-ink max-gdesk:h-12";
const TEXT_LINK = "text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

function isJobLevel(value: number): value is JobLevel {
  return Number.isInteger(value) && value >= 1 && value <= 10;
}
function levelLabel(value: number): string {
  if (!isJobLevel(value)) throw new Error("Invalid catalog level");
  return JOB_LEVEL_LABELS[value];
}

// A different company starts fresh; presence updates alone retain filters and pages.
export function CompanyJobs(props: CompanyJobsProps) {
  return <CompanyJobsContent key={props.company.slug} {...props} />;
}

function CompanyJobsContent({ company, onPickJob, onPasteJobLink, bootstrap, onPickPublicJob, onSettled }: CompanyJobsProps) {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [keyword, setKeyword] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [knownFacets, setKnownFacets] = useState<CompanyJobsResponse["facets"]>();
  const online = useOnlineStatus();
  const id = useId();
  // PERF-jobs-cold (19 Dec 2026): the location default arrives after first paint, and applying it refetched the
  // whole first page — a second /api/companies/<slug>/jobs?location=… measured 1.2 s after the first on a 390
  // load. Wait for that one lookup instead (bounded by its own timeout), then send the preferred location on the
  // first request (D-753): the server picks the busiest matching place and returns it, so the page makes one
  // request and shows the same filter, note and "Show all locations". With no default to apply, the first
  // request goes immediately.
  const { location: preferredLocation, settling } = useDefaultedPreferredLocationState();
  const awaitingDefault = !filters.location && settling;
  const [preferenceDismissed, setPreferenceDismissed] = useState(false);
  const preferLocation = !filters.location && !preferenceDismissed ? preferredLocation : "";
  const query = useCompanyJobs(company.slug, filters, online, !awaitingDefault, preferLocation);
  // Settled is "the first answer is in", not "there are jobs": a failed read and an empty list both decide the height.
  const settled = !query.isPending;
  useEffect(() => { if (settled) onSettled?.(); }, [settled, onSettled]);
  // WALL-job-marker (D-568): a live verified-employee post for one of these jobs, matched by posting link.
  // Same public company read the door uses; offline keeps the page from any request, like the jobs read.
  // PERF-below-fold-reads (29 Dec 2026): this read only feeds the wall marker inside the job rows, and the jobs
  // section is below the hero at 390x844, so it waits until the reader is near the list instead of firing at 0.76 s
  // on a cold load. The observed node is the section the rows render in, so the marker is never missing from a row
  // the reader can already see; the hook answers true without an IntersectionObserver, so no browser is left without
  // the marker for good.
  const [jobsSectionRef, jobsSectionInView] = useInViewOnce<HTMLElement>();
  const companyOpportunities = useQuery({
    queryKey: companyOpportunityKeys.company(company.slug),
    queryFn: () => fetchCompanyOpportunities(company.slug),
    enabled: Boolean(company.slug) && online && jobsSectionInView,
    staleTime: 60_000,
    retry: count => count < 1,
  });
  const livePosts = useMemo(() => companyOpportunities.data ?? [], [companyOpportunities.data]);
  const markerPostFor = (applyUrl: string) => matchWallJobPost(livePosts, applyUrl, Date.now());
  const first = query.data?.pages[0];
  const snapshot = bootstrap && bootstrap.state === "ready" && bootstrap.identity.kind === "directory" && bootstrap.identity.slug === company.slug && Date.parse(bootstrap.validUntil) > Date.now() ? bootstrap : undefined;
  const catalogOlder = Boolean(snapshot && (!first?.syncedAt || (snapshot.checkedAt && Date.parse(first.syncedAt) < Date.parse(snapshot.checkedAt))));
  const initial = snapshot && !filters.location && !filters.level && !filters.function && (query.isPending || query.isError || catalogOlder) ? snapshot : undefined;
  // COMPANY-seo-stale-copy: a document past its validity is not a snapshot this list can paint from (its validUntil has
  // gone), but it is still the document the page was served, and it is the one that has to say how old its jobs are.
  const staleCopy = bootstrap && "listingsStale" in bootstrap && bootstrap.listingsStale === true ? bootstrap : null;
  const jobs = useMemo(() => initial ? initial.jobs : query.isPlaceholderData ? [] : query.data?.pages.flatMap(page => page.jobs) ?? [], [initial, query.data, query.isPlaceholderData]);
  const needle = keyword.trim().toLowerCase();
  const shownJobs = useMemo(() => needle ? jobs.filter(job => job.title.toLowerCase().includes(needle) || ("department" in job && job.department?.toLowerCase().includes(needle))) : jobs, [jobs, needle]);
  const hasFilters = Boolean(filters.location || filters.level || filters.function);
  const available = Boolean(first?.source && first.source.status !== "unverified" && first.completeness !== "unavailable");
  // Z7 (owner, 22 Dec 2026): a company whose source is registered but not verified yet is not the same as one with no
  // source at all, and the page says which it is.
  const sourceUnverified = first?.source?.status === "unverified";
  const sourceRefused = first?.source?.refused === true || first?.source?.status === "dead";
  const viewed = useRef(false);
  const companyPath = `/explore/${encodeURIComponent(company.slug)}`;
  const facets = first?.facets ?? knownFacets;
  const showFilters = available || Boolean(query.isError && knownFacets);
  // D-441: the location picked on /explore pre-picks the busiest matching place once per company and choice;
  // with no job there, the full list stays and one line says so. Clearing or changing the filter is never undone.
  // D-753: the server applies the preferred location on the first request and returns the applied place, so the
  // page shows the same filter, note and "Show all locations" without a second fetch.
  const preferred = preferredLocation;
  const [located, setLocated] = useState<{ preferred: string; place: string | null; others: number } | null>(null);
  useEffect(() => {
    if (!preferLocation || !first || query.isPlaceholderData) return;
    const applied = first.preferredLocation;
    if (!applied) return;
    setLocated(current => current && current.preferred === preferLocation && current.place === applied.place && current.others === applied.others
      ? current
      : { preferred: preferLocation, place: applied.place, others: applied.others });
  }, [preferLocation, first, query.isPlaceholderData]);
  const locationNote = located && available && (preferLocation ? located.preferred === preferLocation : filters.location === located.place)
    ? located.place === null
      ? <p data-testid="company-jobs-location-note" className="mt-2 text-g-meta text-g-ink-2">No {company.name} jobs in {preferred} right now. Showing jobs in other locations.</p>
      : <p data-testid="company-jobs-location-note" className="mt-2 text-g-meta text-g-ink-2">Showing jobs in {located.place}, from your location.{located.others > 0 ? ` ${located.others} more ${located.others === 1 ? "place matches" : "places match"} it in Location.` : ""} <GoalButton variant="ghost" flush onClick={() => changeFilter("location", "")}>Show all locations</GoalButton></p>
    : null;

  useEffect(() => {
    if (available && first && !query.isPlaceholderData) setKnownFacets(first.facets);
  }, [available, first, query.isPlaceholderData]);

  useEffect(() => {
    if (!viewed.current && available && !query.isPlaceholderData && jobs.length > 0) {
      viewed.current = true;
      trackClarityEvent("journey_jobs_viewed");
    }
  }, [available, jobs.length, query.isPlaceholderData]);

  function changeFilter(key: keyof CompanyJobsFilters, value: string) {
    if (key === "location") setPreferenceDismissed(true);
    setFilters(current => ({ ...current, [key]: value }));
    trackClarityEvent("journey_jobs_filtered");
  }
  function clearFilters() {
    setPreferenceDismissed(true);
    setFilters(EMPTY_FILTERS);
    setKeyword("");
    trackClarityEvent("journey_jobs_filtered");
  }

  let body: ReactNode;
  if (!online && (!first || query.isPlaceholderData) && !initial) {
    body = <p role="status" className="mt-4 text-g-meta text-g-ink-2">You’re offline. Connect to load careers-site jobs.</p>;
  } else if ((query.isPending || query.isPlaceholderData) && !initial) {
    body = <div role="status" aria-label="Loading careers-site jobs"><GoalSkeletonRows density="company" count={2} className="mt-4 px-0" /></div>;
  } else if (query.isError && !query.isFetchNextPageError && !initial) {
    body = <div role="alert" className="mt-4">
      <p className="text-g-meta text-g-ink-2">We couldn’t load jobs from the careers site.</p>
      <GoalButton variant="ghost" flush className="mt-1" busy={query.isFetching} busyLabel="Trying again…" disabledReason={!online ? "Go online to try again" : undefined} onClick={() => { void query.refetch(); }}>Try again</GoalButton>
    </div>;
  } else if (!available && !initial) {
    // B8 (D-490, D-431 (4)): a company with no readable source is not an outage; the page keeps the careers link below and this line says what is true.
    // COMPANY-seo-stale-copy (owner, 27 Dec 2026): an empty copy we hold and a source we could not read are two different
    // facts, and this branch used to say the second for both. "We have not managed to look" is a lie about a board we read
    // and found empty, so a stale document in state "empty" says what the last check found and nothing more. The marker
    // above carries when that check was; this line carries what it found, and neither repeats the other.
    body = sourceRefused
      ? <p data-testid="company-jobs-refused" className="mt-4 text-g-meta text-g-ink-2">{refusedLine(company.name)}</p>
      : sourceUnverified
        ? <p className="mt-4 text-g-meta text-g-ink-2">We have {company.name}’s careers source registered but not verified yet, so its openings are not listed here.</p>
        : <p className="mt-4 text-g-meta text-g-ink-2">No listed jobs we can read yet for {company.name}. Its jobs may be on its own careers site.</p>;
  } else if (shownJobs.length === 0) {
    body = <div className="mt-4 text-g-meta text-g-ink-2">
      <p>{hasFilters || needle ? "No listed jobs match these filters." : "No jobs were returned by this careers source."}</p>
      {hasFilters || needle ? <GoalButton variant="ghost" flush onClick={clearFilters}>Clear filters</GoalButton> : null}
    </div>;
  } else {
    body = <>
      {!online ? <p role="status" className="mt-4 text-g-meta text-g-ink-3">You’re offline. Showing the last loaded jobs.</p> : null}
      <ul aria-label="Careers-site jobs" className="mt-2 divide-y divide-g-hairline border-t border-g-hairline">
        {shownJobs.map(job => { const markerPost = markerPostFor(job.applyUrl); const listedLocation = job.locations.join(" · ") || ("rawLocation" in job && !isPlaceholderLocation(job.rawLocation ?? "") ? job.rawLocation : "") || "Location not stated"; return <li key={job.id} className="grid min-w-0 gap-x-4 py-3 gdesk:grid-cols-[minmax(0,1fr)_auto] max-gdesk:py-2">
          <div className="min-h-11 min-w-0">
            <h3 className="line-clamp-2 break-words text-g-label text-g-ink"><GoalJobTitleLink title={job.title} companyName={company.name} applyUrl={job.applyUrl} /></h3>
            <p className="mt-1 flex min-w-0 items-baseline gap-2 text-g-meta text-g-ink-3"><span className="min-w-0 truncate" title={listedLocation}>{listedLocation}</span><span className="shrink-0"> · {levelLabel(job.level)}</span></p>
            {markerPost ? <p data-testid="wall-job-marker" className="mt-1 text-g-meta text-g-ink-2">{WALL_JOB_MARKER_TEXT}</p> : null}
          </div>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 gdesk:col-start-2 gdesk:row-span-2 gdesk:row-start-1 gdesk:flex-col gdesk:items-end gdesk:justify-center">
            {"companyId" in job ? onPickJob ? <GoalButton variant="outline" size="sm" aria-label={`Ask for a referral for ${("title" in job && job.title) || ("roleTitle" in job && job.roleTitle) || "this role"}`} onClick={() => { trackClarityEvent("journey_job_picked"); if (markerPost) onPickJob(job, markerPost); else onPickJob(job); }}>Ask for a referral</GoalButton> : null : onPickPublicJob ? <GoalButton variant="outline" size="sm" aria-label={`Ask for a referral for ${("title" in job && job.title) || ("roleTitle" in job && job.roleTitle) || "this role"}`} onClick={() => { trackClarityEvent("journey_job_picked"); if (markerPost) onPickPublicJob(job, markerPost); else onPickPublicJob(job); }}>Ask for a referral</GoalButton> : null}
            <p className="text-g-meta text-g-ink-3">{ROW_NOTHING_SPENT_LINE}</p>
            {job.publishedAt ? <p className="shrink-0 text-g-meta text-g-ink-3">Posted <GoalNum>{formatDay(job.publishedAt)}</GoalNum></p> : null}
          </div>
        </li>; })}
      </ul>
    </>;
  }

  return <>
  <WarmFirstSection company={{ slug: company.slug, name: company.name }} variant="company" />
  <section ref={jobsSectionRef} aria-label="Jobs from the company careers site" className="mt-6 border-t border-g-hairline pt-4">
    <h2 className="text-g-heading text-g-ink">Jobs at {company.name}</h2>
    {/* COMPANY-seo-stale-copy (owner, 27 Dec 2026): a copy served past its validity says so here, in the jobs section
        and nowhere else, and it says it from the document itself rather than from whichever read filled the list - so a
        stale page never looks current, and a current page never carries the line. The schema refuses the marker on a
        document still inside its validity, so the only way this can render is the way it is meant to. */}
    {staleCopy?.checkedAt
      ? <p data-testid="company-jobs-stale" className="mt-2 text-g-meta text-g-ink-2">Listings last checked <GoalNum>{formatDayTime(staleCopy.checkedAt, { dateFormat: "dmy", timeZone: "Asia/Calcutta" })}</GoalNum> IST.</p>
      : null}
    {/* COMPANY-seo-stale-copy (owner, 27 Dec 2026): what the copy found, when it found nothing. It is said here, from the
        document, for the same reason the marker is: the body below belongs to whichever read filled the list, and a copy we
        hold says what our own last check found whether or not a live read answers. The empty case is not the unreadable one -
        "we could not read" is a different sentence in the body, and this line must never stand in for it. */}
    {staleCopy?.state === "empty" && shownJobs.length === 0
      ? <p data-testid="company-jobs-stale-empty" className="mt-2 text-g-meta text-g-ink-2">{sourceRefused ? refusedLine(company.name) : STALE_EMPTY_LINE}</p>
      : null}
    <CompanyPresence part="line" presence={company.referrerPresence} name={company.name} path={companyPath} />
    {initial ? <>
      <p className="mt-3 text-g-meta text-g-ink-3"><GoalNum>{initial.jobs.length}</GoalNum> of <GoalNum>{initial.total}</GoalNum> jobs from the latest source check.{initial.checkedAt ? <> Checked <GoalNum>{formatDay(initial.checkedAt)}</GoalNum>.</> : null}</p>
      {initial.truncated ? <p className="mt-1 text-g-meta text-g-ink-2">This preview is partial. Open a careers source to see its full list.</p> : null}
      <ul aria-label="Checked careers sources" className="mt-1">{initial.sources.map(source => <li key={source.key}><a href={source.boardUrl} target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 items-center text-g-meta ${TEXT_LINK}`}>Open {company.name}’s {source.provider} careers source<span className="sr-only"> (opens in a new tab)</span></a></li>)}</ul>
      {query.isError ? <p role="status" className="text-g-meta text-g-ink-2">The latest refresh failed. These jobs remain within their checked source window.</p> : null}
    </> : null}
    <MeanwhileCompanies company={company} title={keyword} location={filters.location || preferred} ready={!query.isPending && !query.isPlaceholderData} />
    {showFilters ? <div className="mt-3">
      <GoalButton variant="outline" className="gdesk:hidden max-gdesk:min-w-11" aria-expanded={filtersOpen} aria-controls={`${id}-filters`} onClick={() => setFiltersOpen(open => !open)}>Filters{hasFilters || needle ? " · Active" : ""}</GoalButton>
      <div id={`${id}-filters`} className={`${filtersOpen ? "grid" : "hidden gdesk:grid"} min-w-0 grid-cols-1 gap-2 gdesk:grid-cols-4 max-gdesk:mt-2`}>
        <label className="min-w-0"><span className="sr-only">Title or team</span><input type="search" aria-label="Title or team" placeholder="Title or team" value={keyword} className={SELECT_CLASS} onChange={event => { setKeyword(event.target.value); trackClarityEvent("journey_jobs_filtered"); }} /></label>
        <label className="min-w-0"><span className="sr-only">Location</span><select aria-label="Location" className={SELECT_CLASS} value={filters.location || (preferLocation && located?.preferred === preferLocation ? located.place ?? "" : "")} onChange={event => changeFilter("location", event.target.value)}><option value="">All locations</option>{Object.entries(facets?.locations ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([value, count]) => <option key={value} value={value}>{value} ({count})</option>)}</select></label>
        <label className="min-w-0"><span className="sr-only">Level</span><select aria-label="Level" className={SELECT_CLASS} value={filters.level} onChange={event => changeFilter("level", event.target.value)}><option value="">All levels</option>{Object.entries(facets?.levels ?? {}).sort(([a], [b]) => Number(a) - Number(b)).filter(([value]) => isJobLevel(Number(value))).map(([value, count]) => <option key={value} value={value}>{levelLabel(Number(value))} ({count})</option>)}</select></label>
        <label className="min-w-0"><span className="sr-only">Job function</span><select aria-label="Job function" className={SELECT_CLASS} value={filters.function} onChange={event => changeFilter("function", event.target.value)}><option value="">All functions</option>{Object.entries(facets?.functions ?? {}).sort(([a], [b]) => a.localeCompare(b)).map(([value, count]) => <option key={value} value={value}>{value} ({count})</option>)}</select></label>
      </div>
      {available && !query.isPlaceholderData ? <p data-testid="company-jobs-count" className="mt-2 text-g-meta text-g-ink-3"><GoalNum>{shownJobs.length}</GoalNum>{needle ? ` matching ${shownJobs.length === 1 ? "job" : "jobs"} loaded` : ` ${shownJobs.length === 1 ? "job" : "jobs"} loaded`}{needle && query.hasNextPage ? "; search covers loaded jobs. Load more to search further." : null}</p> : null}
    </div> : null}
    {locationNote}
    {available && first?.completeness === "partial" ? <p className="mt-2 text-g-meta text-g-ink-2">This list is partial and may omit openings.</p> : null}
    {/* JOBS-workday-count-unobservable (D-1283, owner, 26 Dec 2026): the reader's 2,000-posting cap is ours, not the
        board's size, and the listing says when the last pass ended there. The number matches WORKDAY_TOTAL_CAP in
        server/jobSources/workday.ts, the only reader that publishes passEndedAt: "cap" today. */}
    {available && first?.passEndedAt === "cap" ? <p data-testid="company-jobs-pass-cap" className="mt-2 text-g-meta text-g-ink-2">We stop reading a company’s board at 2,000 postings, so this list may be smaller than the full careers board.</p> : null}
    <div aria-live="polite">{body}</div>
    {available && !query.isPending && !query.isPlaceholderData ? <>
      {query.isFetchNextPageError ? <p role="alert" className="mt-3 text-g-meta text-g-ink-2">We couldn’t load the next jobs. Your loaded results are still here.</p> : null}
      {query.hasNextPage ? <GoalButton variant="outline" className="mt-3" busy={query.isFetchingNextPage} busyLabel="Loading more…" disabledReason={!online ? "Go online to load more jobs" : query.isFetching ? "Wait for jobs to finish loading" : undefined} onClick={() => { void query.fetchNextPage(); }}>{query.isFetchNextPageError ? "Try loading more again" : "Load more jobs"}</GoalButton> : null}
    </> : null}
    <CompanyPresence part="share" presence={company.referrerPresence} name={company.name} path={companyPath} />
    {available ? <details className="mt-3 text-g-meta text-g-ink-3"><summary className="min-h-11 cursor-pointer py-3 text-g-ink-2">Careers source details</summary>
      <p>Jobs from {company.name}’s verified careers source.{first?.syncedAt ? <> Last synced <GoalNum>{formatDay(first.syncedAt)}</GoalNum>.</> : null}</p>
      {first?.completeness === "partial" ? null : <p className="mt-1">This list covers this source only, not every company opening.</p>}
    </details> : null}
    <p className="mt-2 text-g-meta text-g-ink-3">Have another role in mind?{onPasteJobLink ? <GoalButton variant="ghost" flush className="ml-1" onClick={() => onPasteJobLink()}>Paste a job link</GoalButton> : <> <Link href="/ask" className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}>Paste a job link</Link></>}</p>
  </section>
  </>;
}
