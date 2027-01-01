import { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { z } from "zod";
import { GoalButton, GoalEmptyState, GoalErrorState, GoalNextStep, GoalNum, GoalSkeletonRows, GOAL_NAV, useIsDesktop, useOnlineStatus } from "@/components/goal";
import { useAuth } from "@/_core/auth";
import { jobsResultsPageCount, jobsResultsPageOffset, jobsResultsPagination, jobsResultsResponseSchema, locatedJobsNoMatchSentence, type JobsResultsFilters as Filters, type JobsResultsJob, type JobsResultsResponse } from "@shared/jobsResults";
import { buildJobsResultsSearch, readJobsResultsUrl } from "@shared/jobsResults";
import { savedJobSearchKey } from "@shared/seekerJobAlerts";
import { jobsPageSeedKey as jobsPageRequestKey, JOBS_SEED_WAIT_MS } from "@shared/jobsListPageHtml";
import { searchListUpdatedLabel } from "@shared/search";
import { completeTargetRoleUrl } from "@shared/referralUrl";
import { DiscoveryFrame } from "../goal/discovery/DiscoveryFrame";
import { modeOfText } from "../goal/home/useLandingBar";
import { JobsResultsFilters } from "./JobsResultsFilters";
// PERF-jobs-script-budget: the detail is a full-viewport sheet over the still-mounted results list, so it
// cannot be dropped from the job route - but it does not belong in the results route's eager graph either.
// JobsResultsDetail's first import is @radix-ui/react-dialog, so a cold /jobs view was paying for the sheet's
// portal, focus trap and scroll lock before anything was tapped. Loaded on demand, the catalogue stops paying
// for a sheet nobody opened; a direct job URL still paints from the served snapshot and the preloaded job
// JSON while this chunk arrives (JobDetailFallback), so nothing flashes.
const JobsResultsDetail = lazyWithReload(() => import("./JobsResultsDetail").then(module => ({ default: module.JobsResultsDetail })));
import { JobsResultsList } from "./JobsResultsList";
import { JobsResultsPagination } from "./JobsResultsPagination";
import { fetchJobById, fetchJobsResultsPage, JOBS_RESULTS_LOAD_ERROR, jobsResultsAskHref, prepareJobsResultsReferral } from "./jobsResultsClient";
import { useJobsResultsNavigation } from "./useJobsResultsNavigation";
import { readJobPagePreload } from "./jobPagePreload";
import { applySeo } from "@/lib/seo";
import { markTitleWritten } from "@/lib/pageTitle";
import { useReachTelemetry } from "@/pages/explore/reachTelemetry";
import { QuietBoundary } from "@/components/app-states/QuietBoundary";
import { lazyWithReload } from "@/lib/lazyWithReload";
import { readJobLink } from "@/lib/jobLink/readJobLink";
import { savePreferredLocation, usePreferredLocationSource } from "@/lib/preferredLocation";
import { useDefaultedPreferredLocationState } from "@/lib/useLocationDefault";
import { adoptEdgeLocationDefault, adoptedEdgeLocationDefault } from "./edgeLocationDefault";
import { SaveSearchAlertButton, readAlertSave, saveSearchDraft, type AlertSaveResume } from "../explore/SaveSearchAlertButton";
import { useWallJobMarkers } from "@/lib/wallJobMarkers";
import { wallJobAskHref } from "@shared/wallJobMarker";

const BestBets = lazyWithReload(() => import("@/components/home/BestBets"));

export const GOAL_PAGE = { goalLine: "Browse roles worth a referral." } as const;

// PERF-jobs-lighthouse: adopt the edge's country once, when this lazily loaded chunk first evaluates. That is
// after the route asks for the page and before it first renders, and outside React's render, so the first render
// already reads the ranked address and paints the list the edge sent. It does nothing off a bare /jobs address.
adoptEdgeLocationDefault();
export { jobsPageRequestKey };

// D-1150: the plain and country-ranked answers are independent. Only validate rows for the exact API key.
const JOBS_SEED_SELECTOR = 'script[data-skipwait-jobs-seed="1"]';
const jobsSeedSchema = z.strictObject({ key: z.string(), response: jobsResultsResponseSchema });

function createJobsPageSeedReader() {
  // Per mount: a later search can discover new streamed scripts without decoding the earlier ones again.
  const scripts = new WeakMap<Element, unknown>();
  const pages = new Map<string, JobsResultsResponse>();
  return (key: string, offset: number) => {
    if (pages.has(key)) return pages.get(key);
    for (const script of Array.from(document.querySelectorAll(JOBS_SEED_SELECTOR))) {
      if (!scripts.has(script)) {
        const raw = script.textContent;
        if (!raw) continue;
        try {
          scripts.set(script, JSON.parse(raw));
        } catch {
          // The HTML parser can still append JSON to this same script while the document loads.
          if (document.readyState !== "loading") scripts.set(script, null);
          continue;
        }
      }
      const parsed = scripts.get(script);
      if (typeof parsed !== "object" || !parsed || !("key" in parsed) || parsed.key !== key) continue;
      const seed = jobsSeedSchema.safeParse(parsed);
      if (!seed.success) continue;
      const { response } = seed.data;
      if (response.nextOffset !== null && response.nextOffset !== offset + response.jobs.length) continue;
      pages.set(key, response);
      return response;
    }
  };
}

// The streamed shell can start React before the seed scripts have been parsed (D-925).
function waitForJobsBody(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      document.removeEventListener("readystatechange", finish);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, JOBS_SEED_WAIT_MS);
    document.addEventListener("readystatechange", finish);
    signal.addEventListener("abort", finish);
  });
}

/** ALERTS-ui: the /jobs filters an alert keeps (title, location, work mode) and the ones it names as not kept. */
export function jobsAlertFilters(filters: Filters) {  const omitted = [
    filters.company?.length ? "company" : null,
    filters.level ? "level" : null,
    filters.function ? "function" : null,
    filters.posted ? "date posted" : null,
    filters.employmentType ? "employment type" : null,
    filters.industry ? "industry" : null,
    filters.postedSalary ? "posted salary" : null,
    filters.referrer ? "verified referrer" : null,
    filters.sort && filters.sort !== "newest" ? "sort" : null,
  ]
    .filter((name): name is string => name !== null);
  return { query: filters.q, location: filters.location ?? null, workMode: filters.workMode ?? null, omitted };
}

type AlertSaveIntent = { readonly filtersKey: string; readonly searchKey: string };

/**
 * ALERTS-jobs-return (D-1164): read the one-shot save marker before /jobs rewrites the address to its
 * canonical search, and remember the valid search it came with so a later search or account cannot use it.
 */
function readAlertSaveIntent(search: string): AlertSaveIntent | null {
  if (!readAlertSave(search)) return null;
  const parsed = readJobsResultsUrl(search);
  if (parsed.error !== null) return null;
  const draft = saveSearchDraft(jobsAlertFilters(parsed.filters));
  if (!draft.ok) return null;
  return {
    filtersKey: buildJobsResultsSearch(parsed.filters, null, 1),
    searchKey: savedJobSearchKey(draft.search),
  };
}

/** D-1029: a ranked loc page splits the page's jobs by the API's locationMatch, the paged list's own headings. */
function RankedJobsList({ jobs, place, locationTotal, selectedId, onSelect }: {
  jobs: JobsResultsJob[];
  place: string;
  locationTotal: number;
  selectedId: number | null;
  onSelect(id: number): void;
}) {
  const here = jobs.filter(job => job.locationMatch === true);
  const elsewhere = jobs.filter(job => !here.includes(job));
  return <>
    {here.length > 0
      ? <section className="mt-4"><h2 className="text-g-label text-g-ink">Matching jobs in {place}</h2><div className="mt-2"><JobsResultsList jobs={here} selectedId={selectedId} onSelect={onSelect} /></div></section>
      : <p data-testid="jobs-ranked-no-match" className="mt-4 text-g-meta text-g-ink-2">{locatedJobsNoMatchSentence(place, locationTotal, elsewhere.length > 0)}</p>}
    {elsewhere.length > 0
      ? <section className="mt-4"><h2 className="text-g-label text-g-ink">Matching jobs in other locations</h2><div className="mt-2"><JobsResultsList jobs={elsewhere} selectedId={selectedId} onSelect={onSelect} /></div></section>
      : null}
  </>;
}

/**
 * PERF-jobs-lighthouse: the streamed /jobs document puts the server-rendered list inside #root, and its cleanup
 * script removes it only when the app has already drawn something there. React's first commit can be empty (the
 * route is a lazy chunk), so the list could stay above the page. The page removes it as it mounts, before paint.
 */
function useRemoveServerList(): void {
  useLayoutEffect(() => {
    document.querySelectorAll('[data-skipwait-snapshot="jobs"]').forEach(node => node.remove());
  }, []);
}

/**
 * PERF-jobs-script-budget: what a direct job URL shows while the detail sheet's chunk loads. It is drawn from
 * the job and description the page function already put in the document, in the sheet's own classes, so the
 * first commit keeps the role, its facts and its description on screen instead of flashing the list behind it.
 */
function JobDetailFallback({ job }: { job: JobsResultsJob }) {
  const preload = readJobPagePreload();
  const blocks = preload.description && preload.description.state === "available" ? preload.description.blocks : [];
  return (
    <div className="g-scope fixed inset-0 z-50 flex h-dvh w-full min-w-0 flex-col overflow-hidden bg-g-surface font-g-sans text-g-ink">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-24 pt-4">
        <p className="text-g-meta text-g-ink-2">{job.companyName}</p>
        <h1 className="mt-1 text-g-ink">{job.title}</h1>
        <section aria-labelledby="job-description" className="mt-6">
          <h2 id="job-description" className="text-g-label text-g-ink">Description</h2>
          {blocks.map((block, index) => block.type === "heading"
            ? <h3 key={index} className="mt-5 text-g-label text-g-ink [overflow-wrap:anywhere]">{block.text}</h3>
            : block.type === "list"
              ? <ul key={index} className="mt-3 list-disc pl-5 text-g-body text-g-ink-2">{block.items.map((item, i) => <li key={i}>{item}</li>)}</ul>
              : <p key={index} className="mt-3 whitespace-pre-wrap text-g-body text-g-ink-2 [overflow-wrap:anywhere]">{block.text}</p>)}
        </section>
      </div>
    </div>
  );
}

export default function JobsResultsPage() {
  useRemoveServerList();
  const { isSignedIn, isLoaded, userId, openSignIn } = useAuth();
  const [, go] = useLocation();
  const nav = useJobsResultsNavigation();
  const recordReach = useReachTelemetry();
  const desktop = useIsDesktop();
  const online = useOnlineStatus();
  const [notice, setNotice] = useState("");
  const [alertSaveIntent, setAlertSaveIntent] = useState<AlertSaveIntent | null>(() =>
    typeof window === "undefined" ? null : readAlertSaveIntent(window.location.search),
  );
  const alertIntentAccount = useRef<string | null | undefined>(undefined);
  // SEARCH-job-pages-pages (D-545): on /jobs/<id>-<slug> the worker has already written that role's
  // title, canonical and JobPosting markup. Overwriting them with the listing's /jobs canonical made the
  // role's own page a duplicate of the listing, so the client leaves the head alone on a job path.
  const onJobPath = typeof window !== "undefined" && /^\/jobs\/[^/]+\/?$/.test(window.location.pathname);
  useEffect(() => {
    if (onJobPath) return;
    applySeo({ title: "Browse roles worth a referral", description: "Search published jobs, compare details, and review referral options before sending a request.", path: "/jobs" });
  }, [onJobPath]);
  // JOBS-phone-job-title (D-1394): the phone GoalAppShell captures the title-write version when it renders and
  // replaces the page's head with its "Roles" fallback unless a write lands before its passive effect runs.
  // This page renders the shell itself, so its own passive effect would run too late after the shell's; a
  // layout effect flush runs before passive effects and marks the worker's role title as written for this commit.
  useLayoutEffect(() => {
    if (onJobPath) markTitleWritten();
  }, [onJobPath]);
  // D-514/D-1122: a /jobs visit with no location in its link starts in the seeker's saved location, or their
  // country when they never chose one; a link that names a location, or any filter change, wins. A place the
  // seeker chose filters (location); a place guessed from the connection ranks (loc) and the rest stays listed.
  // Results wait for that answer (at most the lookup's timeout), so the first list is never worldwide.
  const { location: preferred, settling } = useDefaultedPreferredLocationState();
  const preferredSource = usePreferredLocationSource();
  // D-1029: a loc= link is a chosen place, so it also counts as touched and the country default never adds
  // a strict location filter beside it.
  const locationTouched = useRef(nav.filters.location !== undefined || nav.filters.loc !== undefined);
  // PERF-jobs-lighthouse: a country adopted from the edge before this render is already in the address and is
  // the connection's default, exactly as if the effect below had applied it.
  const [defaulted, setDefaulted] = useState<string | null>(adoptedEdgeLocationDefault);
  const defaultApplies = !locationTouched.current && !nav.error && nav.selectedId === null && nav.filters.location === undefined && nav.filters.loc === undefined;
  const awaitingDefault = defaultApplies && (settling || Boolean(preferred));
  // D-1122: the connection's country is only a guessed place — it ranks (loc, locDefault=1) and is never the
  // strict filter; a saved typed place keeps today's strict Location filter (D-514).
  const rankedDefault = defaulted !== null && nav.filters.loc === defaulted && preferredSource === "network";
  const savedDefault = defaulted !== null && nav.filters.location === defaulted && preferredSource !== "network";
  useEffect(() => {
    if (locationTouched.current || !preferred || nav.error || nav.selectedId !== null || nav.filters.location !== undefined || nav.filters.loc !== undefined) return;
    locationTouched.current = true;
    try {
      // D-1122: the connection's country (source "network", filled by settling) ranks; a saved typed place filters.
      if (preferredSource === "network") nav.filter({ ...nav.filters, loc: preferred }, true, nav.page);
      else nav.filter({ ...nav.filters, location: preferred }, true, nav.page);
      setDefaulted(preferred);
    }
    catch { /* An unusable saved value leaves the search unfiltered. */ }
  }, [preferred, preferredSource, nav]);
  // JOBS-numbered-pages (D-612): one server page of 50 roles at a time, with `page=<n>` in the address.
  const offset = jobsResultsPageOffset(nav.page);
  const [readJobsPageSeed] = useState(createJobsPageSeedReader);
  const { seededPage, streamKey } = useMemo(() => {
    if (nav.error || awaitingDefault || typeof document === "undefined") return {};
    const key = jobsPageRequestKey(nav.filters, nav.page, rankedDefault);
    const seededPage = readJobsPageSeed(key, offset);
    const announced = !seededPage && document.readyState === "loading"
      && Array.from(document.head.querySelectorAll<HTMLMetaElement>('meta[name="skipwait-jobs-stream"]')).some(meta => meta.content === key);
    return { seededPage, streamKey: announced ? key : undefined };
  }, [nav.error, awaitingDefault, nav.filters, nav.page, rankedDefault, offset, readJobsPageSeed]);
  const streamRead = useRef(false);
  const results = useQuery({
    queryKey: ["jobs-results", rankedDefault ? { ...nav.filters, locDefault: "1" } : nav.filters, nav.page],
    queryFn: async ({ signal }) => {
      if (streamKey && !streamRead.current) {
        // Parsing may already have finished between rendering and subscribing to the query.
        if (document.readyState === "loading") await waitForJobsBody(signal);
        signal.throwIfAborted();
        streamRead.current = true;
        const streamedPage = readJobsPageSeed(streamKey, offset);
        if (streamedPage) return streamedPage;
      }
      return fetchJobsResultsPage({ ...nav.filters, offset }, signal, rankedDefault);
    },
    enabled: !nav.error && online && !awaitingDefault,
    retry: false,
    staleTime: 60_000,
    gcTime: 30 * 60_000,
    // The rows the worker already fetched: painting them is the whole point, so they start fresh and are not
    // refetched. While a location default is still being decided the page keeps its skeleton, exactly as
    // before, so the first list a visitor sees is never the worldwide one (D-514).
    initialData: seededPage,
    initialDataUpdatedAt: seededPage ? Date.now() : undefined,
  });
  const first = awaitingDefault ? undefined : results.data;
  const jobs = first?.jobs ?? [];
  // D-1029: a loc link is a ranked place; the count line and split need the API's own locationTotal,
  // so an older answer without it keeps the total line and the flat list.
  const rankedPlace = nav.filters.loc;
  const rankedTotal = rankedPlace !== undefined ? first?.locationTotal : undefined;
  // D-772: a leading "remote" in the words is the Remote work mode; the server answers the split words and
  // the filter, so the page shows the Work mode filter and the URL ?q=data+analyst&workMode=remote.
  // D-777: a bare remote-job phrase comes back with splitWorkMode only; clear the words and apply Remote.
  const splitQuery = first?.splitQuery;
  const splitWorkMode = first?.splitWorkMode;
  const splitLocation = first?.splitLocation;
  const splitPlaceOnly = first?.splitPlaceOnly === true;
  const splitBareJobQuery = first?.splitBareJobQuery === true;
  const splitEmploymentType = first?.splitEmploymentType;
  const splitLevel = first?.splitLevel;
  // D-772/D-770/D-811: a leading "remote" or a hybrid/onsite phrase is the Work mode filter; an inline
  // place is the Location filter; the box shows the split words and the address carries
  // ?q=data+analyst&workMode=remote or ?q=Engineer&location=Bengaluru.
  // D-777/D-796/D-811: a bare work-mode phrase comes back with splitWorkMode only; clear the words and apply it.
  // D-798: "remote in india" / "hybrid jobs in india" comes back with splitWorkMode and splitLocation but no
  // splitQuery; clear the words.
  const nextQuery = splitQuery ?? (splitWorkMode ? "" : undefined);
  useEffect(() => {
    if (splitEmploymentType || splitLevel !== undefined) return;
    if (nextQuery === undefined || (!splitLocation && !splitWorkMode)) return;
    const nextWorkMode = splitWorkMode ?? nav.filters.workMode;
    const nextLocation = splitLocation ?? undefined;
    if (nav.filters.q === nextQuery && nav.filters.workMode === nextWorkMode && nav.filters.location === nextLocation) return;
    if (splitLocation) locationTouched.current = true;
    try { nav.filter({ ...nav.filters, q: nextQuery, workMode: nextWorkMode, location: nextLocation }, true, 1); }
    catch { /* the split answer still shows the jobs */ }
  }, [nextQuery, splitWorkMode, splitLocation, splitEmploymentType, splitLevel, nav]);
  // D-783: the server stripped a job-search word ("engineer jobs", "data analyst roles") and answered the
  // kept words. Mirror them into the box and URL once, keeping the page and every other filter, so the
  // alert, paging and filters use the words actually searched.
  useEffect(() => {
    if (!splitQuery || splitLocation || splitWorkMode || splitLevel !== undefined) return;
    if (nav.filters.q === splitQuery) return;
    try { nav.filter({ ...nav.filters, q: splitQuery }, true, nav.page); }
    catch { /* the split answer still shows the jobs */ }
  }, [splitQuery, splitWorkMode, splitLocation, splitLevel, nav]);
  // D-795: the whole query was job-search words plus a place ("jobs in Bengaluru"); clear the box and
  // apply the Location filter once. A remote place clears the box and sets Work mode Remote through
  // splitWorkMode above.
  useEffect(() => {
    if (!splitPlaceOnly || splitWorkMode === "remote" || !splitLocation || splitLevel !== undefined) return;
    if (nav.filters.q === "" && nav.filters.location === splitLocation) return;
    locationTouched.current = true;
    try { nav.filter({ ...nav.filters, q: "", location: splitLocation }, true, 1); }
    catch { /* the split answer still shows the jobs */ }
  }, [splitPlaceOnly, splitWorkMode, splitLocation, splitLevel, nav]);
  // D-955: a bare job-search phrase ("jobs", "vacancies", "open positions") is the unfiltered jobs list;
  // clear the box and URL once, keeping the page and every other filter, so the alert, paging and filters
  // use the unfiltered list.
  useEffect(() => {
    if (!splitBareJobQuery || nav.filters.q === "") return;
    try { nav.filter({ ...nav.filters, q: "" }, true, nav.page); }
    catch { /* the unfiltered answer still shows the jobs */ }
  }, [splitBareJobQuery, nav]);
  // D-812: a bare employment-type phrase ("full-time", "contract jobs") is the Employment type filter;
  // clear the words and apply the filter once, keeping a split place or work mode the server returned.
  useEffect(() => {
    if (!splitEmploymentType) return;
    const nextWorkMode = splitWorkMode ?? nav.filters.workMode;
    const nextLocation = splitLocation ?? nav.filters.location;
    if (nav.filters.q === "" && nav.filters.employmentType === splitEmploymentType
      && nav.filters.workMode === nextWorkMode && nav.filters.location === nextLocation) return;
    if (splitLocation) locationTouched.current = true;
    try { nav.filter({ ...nav.filters, q: "", employmentType: splitEmploymentType, workMode: nextWorkMode, location: nextLocation }, true, 1); }
    catch { /* the split answer still shows the jobs */ }
  }, [splitEmploymentType, splitWorkMode, splitLocation, nav]);
  // D-892: a career-stage phrase ("fresher engineer", "entry level jobs", "mid level engineer") is the
  // Level filter plus the remaining words; apply both once, keeping a split place or work mode.
  useEffect(() => {
    if (splitLevel === undefined) return;
    const nextQuery = splitQuery ?? "";
    const nextWorkMode = splitWorkMode ?? nav.filters.workMode;
    const nextLocation = splitLocation ?? nav.filters.location;
    if (nav.filters.q === nextQuery && nav.filters.level === splitLevel
      && nav.filters.workMode === nextWorkMode && nav.filters.location === nextLocation) return;
    if (splitLocation) locationTouched.current = true;
    try { nav.filter({ ...nav.filters, q: nextQuery, level: splitLevel, workMode: nextWorkMode, location: nextLocation }, true, 1); }
    catch { /* the split answer still shows the jobs */ }
  }, [splitLevel, splitQuery, splitWorkMode, splitLocation, nav]);
  // D-755/D-452 (8): the list's newest catalog source fetch time; nothing when the API gives no time.
  const updatedLabel = first?.updatedAt ? searchListUpdatedLabel(first.updatedAt) : null;
  const pagination = first ? jobsResultsPagination(nav.page, first.total) : null;
  // A page past the end shows the last page: replace the address with it and load that page.
  const pastEnd = first !== undefined && nav.page > jobsResultsPageCount(first.total);
  useEffect(() => {
    if (pastEnd && first) nav.goToPage(jobsResultsPageCount(first.total), true);
  }, [pastEnd, first, nav]);
  // WALL-job-marker (D-568): live verified-employee posts for the listed posting links, matched by link.
  const jobMarkers = useWallJobMarkers(jobs.map(job => job.applyUrl));
  // A link to one role carries an id the loaded page may not hold: ask for that role directly rather than telling a
  // visitor (or a crawler) the job is not here. 404 keeps the existing "not in these results" message.
  const listedJob = nav.selectedId === null ? undefined : jobs.find(job => job.id === nav.selectedId);
  const missingId = nav.selectedId !== null && listedJob === undefined ? nav.selectedId : null;
  // PERF-job-page-description-lcp (D-1214): the served job page preloads this role, so the detail panel
  // paints on the first commit instead of waiting for the list or the direct read.
  const preloadedJob = readJobPagePreload().job;
  const preloadedSelected = preloadedJob && preloadedJob.id === missingId ? preloadedJob : undefined;
  const directJob = useQuery({
    queryKey: ["job-by-id", missingId],
    queryFn: ({ signal }) => fetchJobById(missingId as number, signal),
    enabled: missingId !== null && online,
    retry: false,
    staleTime: 60_000,
    gcTime: 5 * 60_000,
    initialData: preloadedSelected,
    initialDataUpdatedAt: preloadedSelected ? Date.now() : undefined,
  });
  // PERF-jobs-detail-rows (31 Dec 2026): a phone with a job open shows a fixed inset-0 sheet, so the result rows are
  // not built behind it. The pager goes with them: it used to insert on its own - a 425 px nav appearing out of
  // nothing at whatever moment the results read landed - and when that insert followed the cookie notice's own move
  // it formed a second layout-shift session window on its own (0,0 -> 425,48 at 14.3 s, 0.0522 of the page's 0.0698).
  // Both now commit together, on close, when the person can see them.
  const selected = nav.selectedId === null ? (desktop ? jobs[0] : undefined) : (listedJob ?? directJob.data ?? (preloadedJob && preloadedJob.id === nav.selectedId ? preloadedJob : undefined));
  // One flag for the rows and the pager. Keyed on `selected`, not on `selectedId`: a link to a role that is not in
  // these results has no job to open, and the panel that says so tells the person to choose another role - so the
  // roles, and the pager that moves between them, have to be there.
  const rowsDeferred = !desktop && selected !== undefined;

  // D-2310: a job link typed or pasted into the search box is a request, not keywords. The landing bar's
  // reader decides; a refused link (own-site, short link, private host) still reaches the ask form, which
  // owns its own copy. Malformed text and a link past the form's limit keep today's search handling.
  const handOffJobLink = (text: string): boolean => {
    const reading = readJobLink(text);
    if (modeOfText(text, reading) !== "link") return false;
    if (reading.state === "not-a-link" || (reading.state === "refused" && reading.reason === "too-long")) return false;
    const url = reading.state === "ready" ? reading.url : completeTargetRoleUrl(text).trim();
    try {
      prepareJobsResultsReferral(url); go(jobsResultsAskHref(url)); setNotice("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "We could not prepare this referral request. Please try again.");
    }
    return true;
  };
  const changeFilters = (filters: Filters) => {
    locationTouched.current = true;
    // D-2310: a newly submitted job link opens the request form instead of becoming a /jobs keyword search.
    if (filters.q !== nav.filters.q && handOffJobLink(filters.q)) return;
    try {
      // D-773: a new query starts fresh; exact=1 belongs only to the typed words the person chose to search exactly.
      const next = filters.q !== nav.filters.q ? { ...filters, exact: undefined } : filters;
      nav.filter(next); setNotice("");
      if (nav.filters.location && !filters.location) savePreferredLocation("");
    }
    catch { setNotice("Use up to 200 characters in your search and choose filters from the list."); }
  };
  // D-1122: Show jobs everywhere clears whichever field carries the defaulted place (loc or location).
  const showEverywhere = () => {
    if (rankedDefault) {
      changeFilters({ ...nav.filters, loc: undefined });
      savePreferredLocation("");
    } else changeFilters({ ...nav.filters, location: undefined });
  };
  // D-785: the paste handoff only opens /start; the seeker's own draft is never marked as a sample role.
  const paste = () => { go("/start"); };
  const request = (job: JobsResultsJob) => {
    if (nav.filters.q.trim()) recordReach({ kind: "directory", slug: job.companySlug });
    // A job with a live post asks through that post (its first look, or the poster alone with rules).
    const opportunityId = jobMarkers.get(job.applyUrl);
    if (opportunityId !== undefined) { go(wallJobAskHref(opportunityId, job.applyUrl)); return; }
    try { prepareJobsResultsReferral(job.applyUrl); go(jobsResultsAskHref(job.applyUrl)); }
    catch (error) { setNotice(error instanceof Error ? error.message : "We could not prepare this referral request. Please try again."); }
  };
  const retry = () => { if (online) void results.refetch(); };
  const reset = () => changeFilters({ q: "", location: undefined, industry: undefined });
  const paused = !online || results.fetchStatus === "paused";
  const intentAccount = isLoaded ? (isSignedIn ? userId ?? null : null) : undefined;
  if (alertSaveIntent && alertIntentAccount.current === undefined && intentAccount !== undefined) {
    alertIntentAccount.current = intentAccount;
  }
  const alertFiltersKey = alertSaveIntent && !nav.error ? buildJobsResultsSearch(nav.filters, null, 1) : null;
  const resumeAlertSave = alertSaveIntent !== null && alertFiltersKey === alertSaveIntent.filtersKey
    && (alertIntentAccount.current === undefined || intentAccount === undefined || alertIntentAccount.current === intentAccount);
  const alertResume: AlertSaveResume | null = resumeAlertSave && alertSaveIntent
    ? { searchKey: alertSaveIntent.searchKey, onConsumed: () => setAlertSaveIntent(null) }
    : null;
  useEffect(() => {
    if (!alertSaveIntent) return;
    if (nav.error) { setAlertSaveIntent(null); return; }
    if (buildJobsResultsSearch(nav.filters, null, 1) !== alertSaveIntent.filtersKey) setAlertSaveIntent(null);
  }, [alertSaveIntent, nav.error, nav.filters]);
  useEffect(() => {
    if (!alertSaveIntent || !isLoaded) return;
    const current = isSignedIn ? userId ?? null : null;
    if (alertIntentAccount.current !== undefined && alertIntentAccount.current !== current) setAlertSaveIntent(null);
  }, [alertSaveIntent, isLoaded, isSignedIn, userId]);
  const account = isSignedIn ? <a href={GOAL_NAV.asks.href} className="text-g-ink hover:underline">{GOAL_NAV.asks.label}</a> : <GoalButton size="sm" variant="ghost" onClick={() => openSignIn()}>Sign in</GoalButton>;

  // The fetch throws the server's own sentence when it sent one that is safe to show (serverFailureMessage in
  // jobsResultsClient); render that and keep the constant as the fallback, so a directory or gateway failure is not
  // reported to a seeker as a jobs failure.
  const resultsErrorMessage = results.error instanceof Error && results.error.message.trim() ? results.error.message : JOBS_RESULTS_LOAD_ERROR;
  // JOBS-missing-role-phone: on a phone the direct-job block (a missing role's "not in these results" sentence or
  // an outage's retry) is the grid's second column, which stacks after the 50-row list and pager. Render it before
  // the grid on a phone so it is on the first screen; on desktop it stays in the right-hand column.
  const directJobPanel = nav.selectedId !== null && !selected ? <div className="min-w-0 px-4 py-6 text-g-body text-g-ink-2">
    {/* A link to one role asks the API for that role. A failed read is an outage, not a missing job, so it gets
        a retry instead of "not in these results": the same job usually loads on the next try. */}
    {directJob.isError || !online ? <>
      <div>We could not load this role. It may still be open.</div>
      <GoalButton variant="outline" touch="large" className="mt-4" onClick={() => { void directJob.refetch(); }}>Try again</GoalButton>
    </> : directJob.data === null ? "This job is not in these results. Choose another role or reset your search." : <div role="status" aria-label="Loading this role"><GoalSkeletonRows density="queue" count={2} /></div>}
  </div> : null;
  return (
    <DiscoveryFrame screen="job-explorer" page="discovery-jobs-results" current="/jobs" account={account}>
      <header className="min-w-0 max-w-2xl">
        <h1 className="text-g-display text-g-ink">{GOAL_PAGE.goalLine}</h1>
        <p className="mt-2 text-g-body text-g-ink-2">Compare jobs and referral options.</p>
      </header>
      {isSignedIn ? (
        <QuietBoundary name="jobs-best-bets">
          <Suspense fallback={null}><BestBets /></Suspense>
        </QuietBoundary>
      ) : null}
      <JobsResultsFilters filters={nav.filters} facets={first?.facets} desktop={desktop} onChange={changeFilters} onPaste={paste} />
      {rankedDefault || savedDefault ? <p data-testid="jobs-location-default" className="mt-3 text-g-meta text-g-ink-2">
        {rankedDefault
          ? <>Showing jobs in {defaulted} first, from your internet connection's country.{" "}</>
          : <>Showing jobs in {defaulted}.{" "}</>}
        <GoalButton variant="ghost" flush onClick={showEverywhere}>Show jobs everywhere</GoalButton>
      </p> : null}
      {notice && !selected ? <p role="alert" className="mt-3 text-g-meta text-g-ink">{notice}</p> : null}
      {nav.error ? <GoalEmptyState title={nav.error} action={{ label: "Reset search", onClick: reset }} /> : <>
        {paused ? <p role="status" className="mt-4 text-g-meta text-g-ink">{first ? "You’re offline. Showing cached results; job details and counts may have changed." : "You’re offline. Connect to load jobs for this search. Your filters are kept."}</p> : null}
        {!paused && (results.isPending || awaitingDefault) ? <div role="status" aria-label="Loading job results"><GoalSkeletonRows density="queue" count={5} className="mt-5" /></div> : null}
        {/* PERF-job-page-description-lcp (D-1214): the served job page preloads this role, so its detail paints
            before the list read answers instead of waiting for the whole results page. */}
        {!first && selected ? <div className="mt-5 grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gdesk:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="min-w-0 gdesk:pr-3" />
          <Suspense fallback={desktop ? null : <JobDetailFallback job={selected} />}><JobsResultsDetail job={selected} desktop={desktop} notice={notice} onRequest={() => request(selected)} onClose={nav.close} /></Suspense>
        </div> : null}
        {results.isError ? paused ? <div role="alert" className="mt-4 text-g-meta text-g-ink"><p>{resultsErrorMessage}</p><GoalButton className="min-h-11" disabledReason="Connect to retry" onClick={retry}>Try again</GoalButton></div> : <GoalErrorState className="mt-4" title={resultsErrorMessage} body={first ? "Your loaded results are still here." : "Your search and filters are kept. This is not a zero-match result."} retry={{ label: "Try again", onClick: retry }} /> : null}
        {first ? <>
          {first.correctedQuery ? <p role="status" data-testid="jobs-search-corrected" className="mt-4 text-g-meta text-g-ink-2">
            Showing results for <strong className="font-semibold text-g-ink">{first.correctedQuery}</strong>.{" "}
            <button type="button" onClick={() => changeFilters({ ...nav.filters, exact: "1" })} className="inline-flex min-h-11 items-center text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">
              Search instead for “{nav.filters.q}”
            </button>
          </p> : null}
          <p role="status" className="my-4 text-g-meta text-g-ink-2">
            {rankedPlace !== undefined && rankedTotal !== undefined
              ? <><GoalNum>{rankedTotal.toLocaleString()}</GoalNum> in {rankedPlace} · <GoalNum>{first.total.toLocaleString()}</GoalNum> across all locations</>
              : <><GoalNum>{first.total.toLocaleString()}</GoalNum> {first.total === 1 ? "job matches" : "jobs match"} this search.</>}
            {first.updatedAt && updatedLabel ? <> <time dateTime={first.updatedAt}>{updatedLabel}</time></> : null}
          </p>
          <SaveSearchAlertButton filters={jobsAlertFilters(nav.filters)} resume={alertResume} />
          {first.total > 0 && rankedPlace !== undefined && rankedTotal !== undefined && !rankedDefault ? <p data-testid="jobs-ranked-location" className="mt-3 text-g-meta text-g-ink-2">
            Showing jobs in {rankedPlace} first.{" "}
            <GoalButton variant="ghost" flush onClick={() => { const { loc: _loc, ...rest } = nav.filters; changeFilters(rest); }}>Show jobs everywhere</GoalButton>
          </p> : null}
          {first.total === 0 ? <>
            <GoalEmptyState title="No jobs match this search." body="Try fewer filters, a broader title, or another location." action={{ label: "Reset search", onClick: reset }} />
            <GoalNextStep reason="Have the employer’s job link? Continue to review your referral request and its cost."><GoalButton variant="primary" touch="large" className="mt-4" onClick={paste}>Paste a job link</GoalButton></GoalNextStep>
          </> : pastEnd ? <div role="status" aria-label="Loading the last page of job results"><GoalSkeletonRows density="queue" count={5} className="mt-5" /></div> : <>
            {!desktop && directJobPanel}
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gdesk:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              <div className="min-w-0 gdesk:pr-3">
                {/* PERF-jobs-detail-rows (29 Dec 2026): a phone with a job open shows a fixed inset-0 sheet, so every
                    result row behind it is built and laid out where nobody can see it - 50 rows and a whole-document
                    style recalculation in the commit that follows the results read (CLS/TBT trace, 29 Dec). The read
                    stays where it is, so the list is in hand the moment the sheet closes; only the rows wait. */}
                {/* The rows wait only while the sheet is actually up, and the pager waits with them: one flag, so the
                    pager cannot insert on its own behind the sheet. */}
                {rowsDeferred ? null : rankedPlace !== undefined && rankedTotal !== undefined
                  ? <RankedJobsList jobs={jobs} place={rankedPlace} locationTotal={rankedTotal} selectedId={selected?.id ?? null} onSelect={id => { setNotice(""); nav.select(id, !desktop); }} />
                  : <JobsResultsList jobs={jobs} selectedId={selected?.id ?? null} onSelect={id => { setNotice(""); nav.select(id, !desktop); }} />}
                {rowsDeferred || !pagination ? null : <JobsResultsPagination pagination={pagination} filters={nav.filters} selectedId={nav.selectedId} disabled={paused} onGo={page => { setNotice(""); nav.goToPage(page); }} />}
              </div>
              {selected ? <Suspense fallback={desktop ? null : <JobDetailFallback job={selected} />}><JobsResultsDetail job={selected} desktop={desktop} notice={notice} onRequest={() => request(selected)} onClose={nav.close} /></Suspense> : desktop ? directJobPanel : null}
            </div>
          </>}
        </> : null}
      </>}
    </DiscoveryFrame>
  );
}
