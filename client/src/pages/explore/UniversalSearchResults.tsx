// SEARCH-universal (D-394): the results under the one box. A resolved posting
// shows its company and role, the role title opening the original posting, and
// "Ask for a referral"; a title or keyword answer lists open careers-site jobs,
// newest first, each with the company, its locations, the honest presence label
// ("Referrers here" / "Request now · goes to <Company> employees as they join", D-439),
// the title as the posting link and "Ask for a referral" as the one action (owner, Dec 17 2026, issue 3031).
// An empty job list while no source is live says so instead of claiming no
// such job (D-175).
import { Link, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { isBareJobSearchQuery, type JobsResultsResponse } from "@shared/jobsResults";
import { SEARCH_JOB_LIMIT, type SearchJobHit, type SearchJobLink } from "@shared/search";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalJobTitleLink } from "@/components/goal/GoalJobTitleLink";
import type { UniversalSearchState } from "./universalSearch";
import { ALERTS_DIGEST_ENABLED } from "@shared/seekerJobAlerts";
import { SaveSearchAlertButton } from "./SaveSearchAlertButton";
import { useWallJobMarkers } from "@/lib/wallJobMarkers";
import { WALL_JOB_MARKER_TEXT, wallJobAskHref } from "@shared/wallJobMarker";
import { cityEmptyNotice, JobList, ListUpdatedLine, LocatedJobs } from "./SearchJobList";
import { SearchJobsPaged, readExplorePage } from "./SearchJobsPaged";

const TEXT_LINK = "text-g-ink-2 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink";

/** Case, accent and punctuation folded, so "Stripe " and "stripe" name the same company. */
const fold = (value: string) => value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * SEARCH-company-first-jobs (D-426, D-360 (3)): the company the query names, when it names one exactly: a directory
 * suggestion (whose own jobs carry its slug) or a worldwide candidate (no catalog jobs of its own). Null for a title
 * or keyword search, which keeps the one plain list.
 */
export function namedCompany(state: Pick<UniversalSearchState, "query" | "suggestions" | "discovered" | "kind">): { name: string; slug: string | null } | null {
  // D-768: a pasted company website resolves one directory company; name it like a typed company name.
  if (state.kind === "company-website" && state.suggestions.length === 1) {
    const resolved = state.suggestions[0]!;
    return { name: resolved.name, slug: resolved.slug };
  }
  const q = fold(state.query);
  if (!q) return null;
  const listed = state.suggestions.find(company => fold(company.name) === q || fold(company.slug) === q);
  if (listed) return { name: listed.name, slug: listed.slug };
  const worldwide = state.discovered.find(company => fold(company.name) === q);
  return worldwide ? { name: worldwide.name, slug: null } : null;
}

/**
 * D-1026: one quiet line above a search answer that resolved a shorthand. It is a caption, not a correction:
 * no action, no explanation, no exclamation, and the same shape in the results and the typeahead.
 */
export function AliasCaption({ aliasFor, className = "" }: { aliasFor?: UniversalSearchState["aliasFor"]; className?: string }) {
  if (!aliasFor) return null;
  return <p data-testid="alias-caption" className={`text-g-meta text-g-ink-2 ${className}`.trim()}>Showing {aliasFor.name} for {aliasFor.query}.</p>;
}

export interface UniversalSearchResultsProps {
  state: UniversalSearchState;
  onOpenJobLink(slug: string, url: string, job?: SearchJobHit): void;
}

function JobLinkCard({ link, onOpen, marked }: { link: SearchJobLink; onOpen(slug: string, url: string): void; marked: boolean }) {
  const slug = link.companySlug;
  return (
    <div data-testid="universal-search-job-link" className="rounded-g-tile border border-g-hairline p-4">
      <p className="text-g-label text-g-ink"><GoalJobTitleLink title={`${link.roleTitle ?? "A role"}${link.companyName ? ` at ${link.companyName}` : ""}`} applyUrl={link.url} /></p>
      <p className="mt-1 text-g-meta text-g-ink-3">From the posting.</p>
      {marked ? <p data-testid="wall-job-marker" className="mt-1 text-g-meta text-g-ink-2">{WALL_JOB_MARKER_TEXT}</p> : null}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {slug ? <GoalButton variant="outline" onClick={() => onOpen(slug, link.url)}>Ask for a referral</GoalButton> : null}
      </div>
      {slug ? null : <p className="mt-2 text-g-meta text-g-ink-3">We could not match this posting to a company in the directory. <Link href="/invite" className={TEXT_LINK}>Request this company</Link>.</p>}
    </div>
  );
}

/**
 * D-1020: the query key SearchJobsPaged uses for the same answer (its own request is not duplicated). The
 * "See all jobs" link reads total/locationTotal from that cached answer so its label names the set it opens.
 */
function pagedCountsKey(state: UniversalSearchState) {
  const location = state.location ?? "";
  const rankedLocation = state.rankedLocation ?? location;
  const named = namedCompany(state);
  const remoteJobs = state.remoteJobs === true;
  const splitWorkMode = state.splitWorkMode;
  const remoteInPlace = splitWorkMode === "remote" && Boolean(state.splitLocation);
  const splitEmploymentType = state.splitEmploymentType;
  const splitLevel = state.splitLevel;
  const rankedQuery = state.rankedQuery ?? (remoteInPlace ? "" : named && state.kind === "company-website" ? named.name : state.query.trim());
  const pagedQuery = splitEmploymentType || splitWorkMode || splitLevel !== undefined ? (state.splitQuery ?? "") : rankedQuery;
  const page = readExplorePage(typeof window !== "undefined" ? window.location.search : "");
  return ["explore-jobs-results", pagedQuery, rankedLocation, splitWorkMode ?? "", splitEmploymentType ?? "", splitLevel ?? "", page] as const;
}

/** D-463: name the role actually searched, never a pasted link or a place-only phrase. */
function cityEmptyMessage(state: UniversalSearchState, location: string, query: string) {
  if (state.catalogState !== "ok" || state.locationState !== "none" || !location.trim()) return undefined;
  const place = location.trim().replace(/(^|[\s-])[^\s-]/g, start => start.toUpperCase());
  const role = state.kind === "job-title" && !state.remoteJobs && !state.splitPlaceOnly && !isBareJobSearchQuery(query)
    ? query.trim() : "";
  return `No ${role || "matching"} jobs in ${place} yet.`;
}

export function UniversalSearchResults({ state, onOpenJobLink }: UniversalSearchResultsProps) {
  const [, navigate] = useLocation();
  const listedJobs = state.status === "ready" ? state.jobs : [];
  const listedLink = state.status === "ready" && state.jobLink ? state.jobLink.url : "";
  // WALL-job-marker (D-568): live verified-employee posts for the listed posting links, matched by link.
  const markers = useWallJobMarkers([...listedJobs.map(job => job.applyUrl), ...(listedLink ? [listedLink] : [])]);
  // D-1020: read the paged list's own answer from the cache (enabled: false never fetches); no count until it is there.
  const pagedCounts = useQuery<JobsResultsResponse | undefined>({
    queryKey: pagedCountsKey(state),
    queryFn: () => undefined,
    enabled: false,
    staleTime: 60_000,
  });
  if (state.status !== "ready") return null;
  const { jobLink, jobs } = state;
  // A marked job's ask opens that post's own link (/ask?post=<id>&job=<link>), so the request carries the
  // post id (first look, or the poster alone with rules) and the composer reads its rules and cost first.
  const askFor = (slug: string, url: string, job?: SearchJobHit) => {
    const opportunityId = markers.get(url);
    if (opportunityId !== undefined) { navigate(wallJobAskHref(opportunityId, url)); return; }
    // A row that carries its job widens the call; a resolved posting keeps the exact
    // two-argument call every other caller and test pins.
    if (job) onOpenJobLink(slug, url, job);
    else onOpenJobLink(slug, url);
  };
  const location = state.location ?? "";
  // D-514/D-441 (BUG-2671): a place typed in the one box may have won over the connection's country default;
  // the lists name the place the answer ranked, while an alert keeps the saved place it was offered with.
  const rankedLocation = state.rankedLocation ?? location;
  // A search that names a company shows its own jobs first; another company's job that only mentions the name is
  // labelled, never listed as the named company's (D-360 (3)).
  const named = namedCompany(state);
  // D-759: when the server split an inline place from the words, the full list, the link and the alert use the
  // words it actually searched and the split place; without a split every value stays as today.
  // D-768: a pasted company website searches the resolved company's name, never the URL.
  // D-777: a bare remote-job phrase answered the Remote work-mode list; its "See all jobs" link opens /jobs?workMode=remote.
  // D-795: a place-only answer ("jobs in Bengaluru") lists that place's jobs with no title words to save.
  // D-813: a remote-in-place answer ("remote in india") lists the Remote work mode in that place; its "See all jobs"
  // link opens /jobs?workMode=remote&location=<place> (with the role words when any remain).
  const remoteJobs = state.remoteJobs === true;
  // D-811: a hybrid or onsite phrase answered that work mode's list; the alert is hidden and the links carry the mode.
  const splitWorkMode = state.splitWorkMode;
  const workModeJobs = remoteJobs || splitWorkMode !== undefined;
  const splitPlaceOnly = state.splitPlaceOnly === true;
  const splitLocation = state.splitLocation;
  const remoteInPlace = splitWorkMode === "remote" && Boolean(splitLocation);
  const splitEmploymentType = state.splitEmploymentType;
  const splitLevel = state.splitLevel;
  const splitQuery = state.rankedQuery;
  const rankedQuery = splitQuery ?? (remoteInPlace ? "" : named && state.kind === "company-website" ? named.name : state.query.trim());
  const alertLocation = splitQuery || workModeJobs ? rankedLocation : location;
  // ALERTS-ui: a job-title search can become a saved alert, whether or not anything matches yet (hidden while the
  // digest switch is off). A company or a job link is not a title search, so it never offers one. A work-mode
  // answer carries no title words to save, so it offers none either; a place-only answer carries none.
  const alert = ALERTS_DIGEST_ENABLED && state.kind === "job-title" && !jobLink && !named && !workModeJobs && !splitPlaceOnly && !splitEmploymentType && rankedQuery.length >= 2
    ? <SaveSearchAlertButton filters={{ query: rankedQuery, location: alertLocation || null }} /> : null;
  // The box already offers next steps when nothing matches. A confirmed local verdict still belongs here.
  const pagedQuery = splitEmploymentType || splitWorkMode || splitLevel !== undefined ? (state.splitQuery ?? "") : rankedQuery;
  const cityEmpty = cityEmptyMessage(state, rankedLocation, pagedQuery);
  const notice = cityEmptyNotice(cityEmpty, jobs);
  const caption = <AliasCaption aliasFor={state.aliasFor} className="mb-3" />;
  if (!jobLink && jobs.length === 0) {
    return alert || state.aliasFor || notice ? <section aria-label="Search results" data-testid="universal-search-results" className="mt-6">{caption}{alert}{notice}</section> : null;
  }
  // #3396: the box shows the first SEARCH_JOB_LIMIT jobs; a full page means more may match, so the whole list (with
  // paging, filters and sort) is one link away on /jobs, for the same words and place.
  const seeAll = splitEmploymentType
    ? (!jobLink && jobs.length >= SEARCH_JOB_LIMIT
      ? `/jobs?${new URLSearchParams({ ...(splitWorkMode ? { workMode: splitWorkMode } : {}), employmentType: splitEmploymentType, ...(state.splitQuery ? { q: state.splitQuery } : {}), ...(rankedLocation ? { loc: rankedLocation } : {}) }).toString()}`
      : null)
    // D-892: a career-stage answer keeps its level and kept words in the /jobs link.
    : splitLevel !== undefined
      ? (!jobLink && jobs.length >= SEARCH_JOB_LIMIT
        ? `/jobs?${new URLSearchParams({ ...(state.splitQuery ? { q: state.splitQuery } : {}), level: String(splitLevel), ...(splitWorkMode ? { workMode: splitWorkMode } : {}), ...(rankedLocation ? { loc: rankedLocation } : {}) }).toString()}`
        : null)
    : splitPlaceOnly
    ? (!jobLink && jobs.length >= SEARCH_JOB_LIMIT
      ? (rankedLocation.toLowerCase() === "remote" ? "/jobs?workMode=remote" : rankedLocation ? `/jobs?location=${encodeURIComponent(rankedLocation)}` : null)
      : null)
    : splitWorkMode
      ? (!jobLink && jobs.length >= SEARCH_JOB_LIMIT
        ? `/jobs?${new URLSearchParams({ workMode: splitWorkMode, ...(state.splitQuery ? { q: state.splitQuery } : {}), ...(rankedLocation ? { location: rankedLocation } : {}) }).toString()}`
        : null)
      : remoteJobs
        ? (!jobLink && jobs.length >= SEARCH_JOB_LIMIT ? "/jobs?workMode=remote" : null)
        : !jobLink && jobs.length >= SEARCH_JOB_LIMIT && rankedQuery
          ? `/jobs?${new URLSearchParams({ q: rankedQuery, ...(alertLocation ? { loc: alertLocation } : {}) }).toString()}` : null;
  // #3396 follow-up: a full first page opens the whole list here with numbered pages and Next, ranked by
  // relevance with the chosen place first (D-441). Short answers keep the plain list below.
  // D-811: a work-mode answer pages in that work mode with the split role words (or no words for a bare phrase).
  // D-813: a remote-in-place answer keeps the plain list (the paged read ranks the place first, not filters it)
  // and links to /jobs above.
  const paged = !jobLink && !named && !remoteJobs && !splitPlaceOnly && !remoteInPlace && state.kind === "job-title" && jobs.length >= SEARCH_JOB_LIMIT && (splitWorkMode !== undefined || splitEmploymentType !== undefined || splitLevel !== undefined || rankedQuery.length > 0);
  const own = named?.slug ? jobs.filter(job => job.companySlug === named.slug) : [];
  const others = named ? jobs.filter(job => !own.includes(job)) : [];
  // D-768: a pasted company website names the resolved company, never the URL, in the headings and link.
  const namedLabel = state.kind === "company-website" && named ? named.name : state.query.trim();
  // D-1020/D-1029: the link names the set it opens — for a ranked-place link, the full ranked total (total,
  // never locationTotal and never "in <place>"); for a strict-filter link, the filtered count and place when
  // that answer is cached; numberless when neither is known.
  const rankedPlaceLink = Boolean(splitEmploymentType) || splitLevel !== undefined || (!splitPlaceOnly && !splitWorkMode && !remoteJobs);
  const seeAllCount = paged ? ((rankedPlaceLink || !rankedLocation) ? pagedCounts.data?.total : pagedCounts.data?.locationTotal) : undefined;
  const seeAllLabel = seeAllCount !== undefined
    ? `See all ${seeAllCount.toLocaleString()} ${seeAllCount === 1 ? "job" : "jobs"} for “${namedLabel}”${!rankedPlaceLink && rankedLocation ? ` in ${rankedLocation}` : ""}`
    : `See all jobs for “${namedLabel}”`;
  const plainList = jobs.length > 0 ? (rankedLocation ? <LocatedJobs jobs={jobs} label="Matching jobs" location={rankedLocation} markers={markers} onOpenJobLink={askFor} /> : <JobList jobs={jobs} label="Jobs" heading={false} markers={markers} onOpenJobLink={askFor} />) : null;
  return (
    <section aria-label="Search results" data-testid="universal-search-results" className="mt-6">
      {caption}
      {jobLink ? <JobLinkCard link={jobLink} onOpen={askFor} marked={markers.has(jobLink.url)} /> : null}
      {alert}
      {!jobLink && jobs.length > 0 && !paged ? <ListUpdatedLine updatedAt={state.updatedAt} /> : null}
      {!paged ? notice : null}
      {named ? (
        <>
          {own.length > 0 ? <LocatedJobs jobs={own} label={`Jobs at ${named.name}`} location={rankedLocation} markers={markers} onOpenJobLink={askFor} /> : null}
          {others.length > 0 ? <JobList jobs={others} label={`Other jobs that mention “${namedLabel}”`} heading markers={markers} onOpenJobLink={askFor} /> : null}
        </>
      ) : paged ? (
        <SearchJobsPaged key={`${pagedQuery}|${rankedLocation}|${splitWorkMode ?? ""}|${splitEmploymentType ?? ""}|${splitLevel ?? ""}`} query={pagedQuery} location={rankedLocation} workMode={splitWorkMode} employmentType={splitEmploymentType} level={splitLevel} onOpenJobLink={onOpenJobLink} cityEmpty={cityEmpty} fallback={<>{notice}{plainList}</>} />
      ) : plainList}
      {seeAll ? <p className="mt-4 text-g-body"><Link href={seeAll} className={TEXT_LINK}>{seeAllLabel}</Link></p> : null}
    </section>
  );
}
