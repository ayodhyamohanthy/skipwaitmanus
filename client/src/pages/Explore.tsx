// Find a referral, redesigned to the doctrine (D-048-p3-live-review-find;
// contract "Get referred." in docs/plans/GOAL_UI_MIGRATION.md): the seeker
// home of the contract. It opens with the goal line, holds the search inside
// the single "Your next step" block with one black commit ("Search": opens
// matching roles on /jobs, a named company or a resolved posting, routes
// an unlisted company to the paste-a-link path on /ask, and otherwise hands
// the seeker to the filtered list), states the free-credit line from the
// shared money copy, and closes with the three-step how-it-goes. The ask
// drawer (desktop: docked 480px column, no scrim; phone: full-height sheet)
// and its composer machinery (useAskComposer, shared with the company page)
// load on first interaction in a lazy chunk (PERF-explore-lcp, D-521), so
// explore.html's first-paint graph stays small; every number comes from GET /api/companies,
// /api/credits/summary and the live send response; D-176: availability never
// appears in the directory - it only routes the sent ask.
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { MapPin, Search } from "lucide-react";
import { Link, useLocation, useSearch } from "wouter";
import { GoalAppShell } from "@/components/goal/GoalAppShell";
import { GoalButton } from "@/components/goal/GoalButton";
import { GoalFilterChip } from "@/components/goal/GoalFilterChip";
import { GoalCompanyRow } from "@/components/goal/GoalListRow";
import { GoalNextStep } from "@/components/goal/GoalNextStep";
import { GoalNum } from "@/components/goal/GoalNum";
import { GoalEmptyState, GoalErrorState, GoalSkeletonRows } from "@/components/goal/GoalStates";
import { useIsDesktop } from "@/components/goal/useIsDesktop";
import { LocationPicker } from "@/components/location/LocationPicker";
import { readPreferredLocation, savePreferredLocation, usePreferredLocationSource } from "@/lib/preferredLocation";
import { useDefaultedPreferredLocationState } from "@/lib/useLocationDefault";
import { NearMeButton } from "@/components/location/NearMeButton";
import { locationSourceHelp } from "@shared/locationDefault";
import { preferredLocationSchema } from "@shared/jobLocation";
import { SEARCH_TRY_CHIPS, SEARCH_TRY_LABEL } from "@shared/landingMeta";
import { SEARCH_JOB_LINK_MAX, SEARCH_QUERY_MAX, type SearchJobHit } from "@shared/search";
import { askCostLine, FREE_ASKS_CHIP } from "@shared/moneyCopy";
import { EMPTY_EXPLORE_JOB_FILTERS, exploreJobsHref, type ExploreJobFilters } from "./explore/exploreJobFilters";
import { ExploreJobFilterRow } from "./explore/ExploreJobFilterRow";
import { exploreDescription, useCompanyDirectory } from "@/lib/companyDirectory";
import { trackClarityEvent } from "@/lib/clarity";
import { SEARCH_SERVER_ERROR } from "@/lib/searchRequest";
import { applySignedInSeo } from "@/lib/pageTitle";
import { EXPLORE_ROUTE_META } from "@shared/signedInRouteMeta";
import type { ExploreAskControls } from "./explore/ExploreAskDrawer";
import { askJobFromSearchHit, type AskJobSelection } from "./explore/askJobSelection";
import { companyMatches, DIRECTORY_CHUNK_SIZE, directorySummary, filterCompanies, FILTER_FUNCTIONS, visibleDirectoryChunk } from "./explore/findModel";
import { COMPANY_TYPEAHEAD_ENABLED } from "./explore/useCompanySearch";
import { orderCompanyOptions } from "./explore/companyOptionOrder";
import { saveAskPrefillForHandover, searchNoMatchLine, useUniversalSearch, type UniversalSearchState } from "./explore/universalSearch";
import { AliasCaption } from "./explore/AliasCaption";
import { searchCommit } from "./explore/searchCommit";
import { useReachTelemetry } from "./explore/reachTelemetryHook";
import { SearchCorrection } from "./explore/SearchCorrection";
import { DISCOVERED_REQUEST_ENABLED, type DiscoveredCompany } from "@shared/companies";
import { DISCOVERED_JOBS_ENABLED } from "@shared/discoveredJobs";
import { saveDiscoveryHandoff } from "./explore/discoveryHandoff";
import { SkippyEntry } from "./explore/SkippyEntry";
import { markSearchSettled } from "@/lib/jobRowsPainted";

// PERF-explore-lcp (#2566, D-521): the Ask drawer and its composer code load on first interaction.
const ExploreAskDrawer = lazy(() => import("./explore/ExploreAskDrawer"));
// EXPLORE-real-device-paint (D-1168, issue 4994): opening a company loads the ask drawer's 43-asset chunk
// graph (~75 KB, ~1.5 s on slow 4G) before the drawer's first paint. Warm that chunk after the first paint
// so the drawer opens without waiting for it; the visible page is unchanged.
// FIX-unit-explore-teardown-flake (D-1372): the warm-up is an optimisation only. Handle a late or aborted
// chunk load so a test file that tears its jsdom environment down mid-import never leaves an unhandled rejection.
const warmExploreAskDrawer = () => import("./explore/ExploreAskDrawer").catch(() => undefined);
// PERF-phone-budget-2500-next: the below-the-fold panels (best bets, company demand, discovered-company
// jobs) are not needed for the first paint; loading them on demand keeps their chunks out of the graph.
const BestBets = lazy(() => import("@/components/home/BestBets"));
const CompanyDemandList = lazy(() => import("@/components/demand/CompanyDemandList").then(module => ({ default: module.CompanyDemandList })));
const DiscoveredCompanyJobs = lazy(() => import("./explore/DiscoveredCompanyJobs").then(module => ({ default: module.DiscoveredCompanyJobs })));
// PERF-phone-budget-2500-next: the search results (and the job-posting place tables they carry) render only
// once a search has answered; loading them on demand keeps them out of /explore's first-paint graph.
const UniversalSearchResults = lazy(() => import("./explore/UniversalSearchResults").then(module => ({ default: module.UniversalSearchResults })));

/** Keep other params and the hash; carry the typed words as `q` and the chosen place as `location` so the search URL is shareable and reloads (#2908, D-602). */
export function exploreSearchHref(currentHref: string, query: string, location?: string): string {
  const url = new URL(currentHref);
  if (query) url.searchParams.set("q", query); else url.searchParams.delete("q");
  if (location !== undefined) {
    const place = location.trim();
    if (place) url.searchParams.set("location", place); else url.searchParams.delete("location");
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** D-720: change only the named parameters on /explore (company add/remove keeps q, location and page). */
export function exploreHrefWithParams(currentSearch: string, changes: Readonly<Record<string, string | null>>): string {
  const params = new URLSearchParams(currentSearch);
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const search = params.toString();
  return search ? `/explore?${search}` : "/explore";
}

// EXPLORE-drawer-back (D-1163): an in-page drawer open adds one history entry, marked in
// history.state. Back closes the drawer and keeps the same results; dismissing clears `company`
// in that entry (reused on the next open), while a direct ?company= link is cleared in place.
const DRAWER_ENTRY_FLAG = "exploreDrawer";
const historyStateRecord = (): Record<string, unknown> | null => {
  const state: unknown = typeof window !== "undefined" ? window.history.state : null;
  return state && typeof state === "object" ? state as Record<string, unknown> : null;
};
const onPushedDrawerEntry = () => historyStateRecord()?.[DRAWER_ENTRY_FLAG] === true;
const pushedDrawerState = () => ({ ...(historyStateRecord() ?? {}), [DRAWER_ENTRY_FLAG]: true });

// The goal line is the seeker's goal in their words; the directory IS the
// next step, so the search lives inside the block. The page does not export
// GOAL_PAGE yet: §1.7's assertGoalPage needs exactly one h1, and the goal
// shell renders a second h1 of its own (GoalShell.tsx:150, foundation-owned)
// — the recorded blocker for every GoalAppShell page (D-048-p3-live-review-
// conversation's landing record). Exporting it before that passes would be a
// claim the page's own test could not make.
export default function Explore() {
  const [, navigate] = useLocation();
  const phone = !useIsDesktop();
  const search = useSearch();
  const directory = useCompanyDirectory();
  const recordReach = useReachTelemetry();
  const companies = directory.data?.companies;

  const [selectedSlug, setSelectedSlug] = useState<string | null>(() => new URLSearchParams(search).get("company"));
  const [drawerOpen, setDrawerOpen] = useState(() => Boolean(new URLSearchParams(search).get("company")));
  const closeTimer = useRef<number | null>(null);
  // EXPLORE-drawer-back (D-1163): the control that opened the drawer gets focus back when it closes.
  const drawerOpener = useRef<HTMLElement | null>(null);
  // The company the form was written for. Reopening the same company keeps the
  // draft; picking another one starts empty instead of carrying its link and reasons.
  const formCompany = useRef<string | null>(selectedSlug);
  // Pre-filter from the landing search bar (QA fix, #407, kept in this wave): /explore?q=...
  const [query, setQuery] = useState(() => new URLSearchParams(search).get("q") ?? "");
  // EXPLORE-directory-chunk (D-590): the directory shows 24 rows at a time; a query or function change resets the chunk.
  const [visibleCount, setVisibleCount] = useState(DIRECTORY_CHUNK_SIZE);
  const [fn, setFn] = useState<(typeof FILTER_FUNCTIONS)[number] | null>(null);
  // EXPLORE-filters: level, date posted, work mode and stated salary. They travel to /jobs in the same
  // navigation as the words and the place, and the /jobs aggregate applies them in its one request -
  // so this row adds no round trip and needs no facets of its own.
  const [jobFilters, setJobFilters] = useState<ExploreJobFilters>(EMPTY_EXPLORE_JOB_FILTERS);

  const company = selectedSlug ? companies?.find(item => item.slug === selectedSlug) ?? null : null;
  // EXPLORE-real-device-paint (D-1168, issue 4994): warm the ask drawer's chunk graph after the first paint,
  // so opening a company does not wait for its 43 assets on a slow phone. No visible change.
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    let cancelled = false;
    const warm = () => { if (!cancelled) void warmExploreAskDrawer(); };
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, options?: { timeout?: number }) => number }).requestIdleCallback;
    if (typeof idle === "function") {
      const id = idle(warm, { timeout: 2500 });
      return () => {
        cancelled = true;
        (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback?.(id);
      };
    }
    if (typeof window.requestAnimationFrame === "function") {
      let timer: number | undefined;
      const frame = window.requestAnimationFrame(() => { timer = window.setTimeout(warm, 0); });
      return () => { cancelled = true; window.cancelAnimationFrame(frame); if (timer !== undefined) window.clearTimeout(timer); };
    }
    const timer = window.setTimeout(warm, 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, []);
  // PERF-explore-lcp: the composer lives in the lazy Ask drawer; this ref carries the page's own calls to it.
  const askControls = useRef<ExploreAskControls | null>(null);
  const [askPendingUrl, setAskPendingUrl] = useState<string | null>(null);
  const [askPendingJob, setAskPendingJob] = useState<AskJobSelection | null>(null);
  // D-394: the one box answers a company name, a company website, a job link
  // or a job title through GET /api/search; off sends nothing.
  const typeahead = COMPANY_TYPEAHEAD_ENABLED;
  // D-602: a shared /explore link carries the chosen place as `location`; it wins over the saved
  // preference and is saved before the default lookup runs so the recipient opens the same city.
  const [urlLocation] = useState(() => {
    const parsed = preferredLocationSchema.safeParse(new URLSearchParams(search).get("location") ?? "");
    if (!parsed.success) return "";
    if (readPreferredLocation() !== parsed.data) savePreferredLocation(parsed.data);
    return parsed.data;
  });
  // D-441: the seeker's location ranks search jobs there first; company pages read the same choice.
  // D-514: with nothing ever chosen, it starts as the visitor's country (named under the box).
  // PERF-explore-one-search (D-1232): wait for the country-default lookup to settle (bounded by
  // LOCATION_DEFAULT_TIMEOUT_MS) before the first search, so one query sends one /api/search and the
  // first list is never worldwide-then-jumping. A saved place or a shared ?location= skips the wait.
  const { location: preferredLocation, settling: defaultSettling } = useDefaultedPreferredLocationState();
  // SEARCH-dual-bar-chips (D-477): the place field sits inside the one bar. Typing saves after a short
  // pause (D-441, so no search runs on every letter); a Try: preset or "Use my location" saves at once.
  const locationSource = usePreferredLocationSource();
  const [location, setLocation] = useState(urlLocation || preferredLocation);
  const locationHelpId = useId();
  useEffect(() => { setLocation(current => (current.trim() === preferredLocation ? current : preferredLocation)); }, [preferredLocation]);
  useEffect(() => {
    if (location.trim() === preferredLocation) return;
    const timer = window.setTimeout(() => {
      savePreferredLocation(location);
      trackClarityEvent("journey_location_set");
    }, 400);
    return () => window.clearTimeout(timer);
  }, [location, preferredLocation]);
  // The box owns the exact words and the place; keep /explore?q= and ?location= in step with them so a
  // reload or shared link reopens the same title-plus-city search without rewriting it (#2908, D-602).
  const syncUrl = (nextQuery: string, nextLocation: string, dropPage = false) => {
    if (typeof window === "undefined" || window.location.pathname !== "/explore") return;
    let href = exploreSearchHref(window.location.href, nextQuery, nextLocation);
    if (dropPage) {
      const url = new URL(href, window.location.origin);
      url.searchParams.delete("page");
      href = `${url.pathname}${url.search}${url.hash}`;
    }
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (href !== current) window.history.replaceState(window.history.state, "", href);
  };
  const updateQuery = (next: string) => {
    setQuery(next);
    setVisibleCount(DIRECTORY_CHUNK_SIZE);
    syncUrl(next, location, true);
  };
  // D-720: a seeker-chosen location resets the search pager to page 1 and drops page from the address.
  const updateLocation = (next: string) => {
    setLocation(next);
    syncUrl(query, next, true);
  };
  useEffect(() => { syncUrl(query, location); }, [query, location]);
  // SEARCH-company-typos (D-498): the query the seeker chose to search exactly ("Search instead for …").
  const [exactFor, setExactFor] = useState<string | null>(null);
  const companySearch = useUniversalSearch(query, typeahead, preferredLocation, { exactQuery: exactFor }, locationSource === "network", defaultSettling);
  // EXPLORE-rows-gate (31 Dec 2026): the shell's widget reads wait for the rows, and the ceiling that keeps
  // them reachable is measured from here - the moment the search has an answer - not from first paint, so the
  // gate never opens ahead of a list that is about to arrive.
  useEffect(() => {
    if (companySearch.status === "ready" || companySearch.status === "error" || companySearch.status === "invalid") markSearchSettled();
  }, [companySearch.status]);
  // SEARCH-worldwide-company-jobs (D-423): the worldwide company the seeker picked; its jobs replace the search results.
  const [pickedDiscovered, setPickedDiscovered] = useState<DiscoveredCompany | null>(null);
  const discoveredJobs = typeahead && DISCOVERED_JOBS_ENABLED;
  // D-768: a pasted company website resolves one directory company; show its row like a typed company name.
  const websiteCompany = companySearch.status === "ready" && companySearch.kind === "company-website" && companySearch.suggestions.length === 1
    ? companySearch.suggestions[0]! : null;
  const shown = useMemo(() => {
    const filtered = filterCompanies(companies ?? [], { query, fn });
    if (filtered.length > 0 || !websiteCompany) return filtered;
    const row = (companies ?? []).find(item => item.slug === websiteCompany.slug);
    return row && companyMatches(row, { query: "", fn }) ? [row] : [];
  }, [companies, query, fn, websiteCompany]);
  const summary = directorySummary(shown);
  const visibleCompanies = visibleDirectoryChunk(shown, visibleCount);
  const hasMoreCompanies = visibleCount < shown.length;
  // The server suggests by company name; the directory filter also matches function and industry.
  // "Unlisted" needs both: an answered search with no company and no directory row for the query.
  // Whether the company exists is a question about the query alone: the active
  // function chip only narrows what the directory shows, so it never makes a company unlisted.
  const queryMatches = useMemo(() => {
    // PERF-explore-warm-budget: with no function chip active, this is the same question `shown`
    // already answered - same query, same null function filter, and both fall back to the same
    // single website row - so reuse it instead of filtering and sorting the directory a second
    // time on mount. A chip narrows what the directory shows without changing whether the company
    // exists, which is why only that case needs its own pass.
    if (fn === null) return shown;
    const filtered = filterCompanies(companies ?? [], { query, fn: null });
    if (filtered.length > 0 || !websiteCompany) return filtered;
    const row = (companies ?? []).find(item => item.slug === websiteCompany.slug);
    return row ? [row] : [];
  }, [companies, query, websiteCompany, fn, shown]);
  const queryMatched = queryMatches.length > 0;
  const noMatch = typeahead && Boolean(companies) && companySearch.status === "ready" && companySearch.noMatch && !queryMatched;
  // No empty-directory claim while the search is in flight, failed, or suggested a company the filter misses.
  // When the query does match rows the chip hides, the filter empty state is the truthful line and stays.
  // Invalid input speaks for itself (the typeahead's invalid line), so the directory never claims the company is missing.
  const searchSpeaks = typeahead && (companySearch.status === "invalid" || (!queryMatched && (companySearch.status === "loading" || companySearch.status === "error" || (companySearch.status === "ready" && (companySearch.suggestions.length > 0 || companySearch.discovered.length > 0 || companySearch.jobs.length > 0 || companySearch.jobLink !== null || companySearch.catalogState === "unavailable")))));

  useEffect(() => { applySignedInSeo({ title: "Find a referral", description: exploreDescription(companies ?? []) ?? EXPLORE_ROUTE_META.description, path: "/explore" }); }, [companies]);

  const clearCloseTimer = () => {
    if (closeTimer.current !== null) { window.clearTimeout(closeTimer.current); closeTimer.current = null; }
  };
  useEffect(() => () => { if (closeTimer.current !== null) window.clearTimeout(closeTimer.current); }, []);
  // EXPLORE-drawer-back (D-1163): the closed drawer returns focus to the control that opened it;
  // when that row is gone (the results changed) focus falls back to the list, then the search box.
  const restoreDrawerFocus = () => {
    const opener = drawerOpener.current;
    drawerOpener.current = null;
    if (typeof document === "undefined") return;
    if (opener && opener.isConnected) { opener.focus({ preventScroll: true }); return; }
    const fallback = listRef.current?.isConnected ? listRef.current : document.querySelector<HTMLElement>('[data-testid="goal-search-input"] input');
    fallback?.focus({ preventScroll: true });
  };
  const selectCompany = (slug: string) => {
    // Shared by Find, directory rows and job-result actions: count only here,
    // not again in the nested openJobLink/findCompany callbacks.
    if (query.trim()) recordReach({ kind: "directory", slug });
    clearCloseTimer();
    setAskPendingUrl(null);
    if (formCompany.current !== slug) {
      formCompany.current = slug;
      askControls.current?.resetForm();
    }
    if (!drawerOpen && typeof document !== "undefined" && document.activeElement instanceof HTMLElement && document.activeElement !== document.body) drawerOpener.current = document.activeElement;
    setSelectedSlug(slug);
    setDrawerOpen(true);
    const currentSearch = typeof window !== "undefined" ? window.location.search : "";
    const href = exploreHrefWithParams(currentSearch, { company: slug });
    const pushed = onPushedDrawerEntry();
    // From a list entry: one new history entry, so Back closes the drawer and keeps the list.
    // Already on a drawer entry (ours, or a direct link): keep one entry and our marker.
    if (!pushed && new URLSearchParams(currentSearch).get("company") === null) navigate(href, { state: pushedDrawerState() });
    else navigate(href, { replace: true, ...(pushed ? { state: pushedDrawerState() } : {}) });
  };
  // Radix keeps the closing content mounted for its 200 ms exit (D-077(1)); the
  // company clears after it, while the route changes at once so the URL stays honest.
  const dismissDrawer = (after: () => void) => {
    setDrawerOpen(false);
    clearCloseTimer();
    after();
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null;
      setSelectedSlug(null);
      setAskPendingUrl(null);
      askControls.current?.clearAfterClose();
      restoreDrawerFocus();
    }, 200);
  };
  // EXPLORE-drawer-back (D-1163): dismissing clears only `company` in the current entry, in place
  // (the entry an in-page open added is reused, never popped, so repeated cycles stay bounded and
  // a direct ?company= link never calls Back on history this page does not know).
  const leaveDrawerEntry = () => {
    const href = exploreHrefWithParams(typeof window !== "undefined" ? window.location.search : "", { company: null });
    if (onPushedDrawerEntry()) navigate(href, { replace: true, state: pushedDrawerState() });
    else navigate(href, { replace: true });
  };
  const closeDrawer = (open: boolean) => {
    if (open || !selectedSlug) return;
    dismissDrawer(leaveDrawerEntry);
  };

  const another = () => {
    dismissDrawer(() => {
      askControls.current?.resetForm({ clearResume: true });
      leaveDrawerEntry();
    });
  };
  // EXPLORE-drawer-back (D-1163): Back closes the open drawer with no further navigation, and
  // Forward reopens the entry the address names with that entry's company and a fresh job role.
  useEffect(() => {
    const onPopState = () => {
      const slug = new URLSearchParams(window.location.search).get("company");
      if (!slug) { dismissDrawer(() => {}); return; }
      clearCloseTimer();
      setAskPendingUrl(null);
      setAskPendingJob(null);
      if (formCompany.current !== slug) {
        formCompany.current = slug;
        askControls.current?.resetForm();
      }
      setSelectedSlug(slug);
      setDrawerOpen(true);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const clearFilters = () => { updateQuery(""); setFn(null); setJobFilters(EMPTY_EXPLORE_JOB_FILTERS); };

  // The next step's single black commit: an unambiguous search opens the
  // company's door; an answered no-match routes to /ask's paste-a-link path
  // (the same hand-off the typeahead's no-match state offers); anything else
  // hands the seeker to the filtered list. Unlisted needs an answered read
  // (the file's own invariant above): /ask is never the answer while the
  // directory is loading or failed, and the query alone decides — the active
  // function chip only narrows the list, so it never makes a company unlisted.
  const unlistedAnswered = noMatch || (!typeahead && Boolean(companies) && !directory.isError && !queryMatched);
  const jobTitleAnswer = typeahead && companySearch.status === "ready" && companySearch.kind === "job-title";
  const universalCommit = typeahead ? searchCommit(companySearch) : null;
  const invalidId = useId();
  const invalidMessage = typeahead && companySearch.status === "invalid" ? invalidSearchMessage(companySearch) : undefined;
  // An enabled commit must always do something (N6): the one remaining no-op is
  // an empty filtered list where the query names several (or no) companies.
  const commitDoesNothing = !jobTitleAnswer && shown.length === 0 && !unlistedAnswered && queryMatches.length !== 1 && universalCommit === null;
  const commitBlockedReason = commitDoesNothing
    ? searchSpeaks
      ? "Pick a company from the suggestions."
      : queryMatched
        ? "Clear the filters to see matching companies."
        : "Widen the name to see matches."
    : undefined;
  // KEYWORD-ask: a result row carries the catalog job it answered with, so the request
  // names that opening (its id is the handle the ask route resolves) instead of relying
  // on the posting page being readable. A plain link with no hit keeps the URL path.
  const openJobLink = (slug: string, url: string, job?: SearchJobHit) => {
    selectCompany(slug);
    const selection = job ? askJobFromSearchHit(job) : null;
    if (askControls.current) {
      if (selection) askControls.current.selectJob(selection);
      else askControls.current.onUrlChange(url);
    } else {
      // The drawer's chunk has not loaded yet: hold the job itself, not only its URL,
      // so the first send still names the opening the row answered with.
      setAskPendingUrl(url);
      setAskPendingJob(selection);
    }
  };
  // EXPLORE-results-change-search (D-14000): the result's "Change search" control scrolls the search
  // card into view and focuses its input; no state, query, results or URL changes.
  const searchCardRef = useRef<HTMLDivElement | null>(null);
  const changeSearch = () => {
    const card = searchCardRef.current;
    if (!card) return;
    card.scrollIntoView({ block: "center" });
    card.querySelector<HTMLInputElement>('[data-testid="goal-search-input"] input')?.focus({ preventScroll: true });
  };
  const findCompany = () => {
    if (!query.trim() || invalidMessage) return;
    if (universalCommit) {
      if (universalCommit.kind === "title-results") {
        // SPEC-first-ask A: keep the typed words and current place, not the first job's company.
        // EXPLORE-filters: the row's choices go with the words and the place, in one URL the /jobs
        // page already parses.
        navigate(exploreJobsHref(query, location, jobFilters));
      } else if (universalCommit.kind === "job") {
        const { job } = universalCommit;
        openJobLink(job.companySlug, job.applyUrl, job);
      } else if (universalCommit.kind === "link") openJobLink(universalCommit.slug, universalCommit.url);
      else selectCompany(universalCommit.slug);
      return;
    }
    if (unlistedAnswered) {
      const line = searchNoMatchLine(query, companySearch.kind);
      // ASK-fresh-link-wins: the pasted link the seeker is handing to /ask beats any older saved prefill.
      saveAskPrefillForHandover(line.href);
      navigate(line.href);
      return;
    }
    if (jobTitleAnswer) {
      // D-802: never open a partial company suggestion for a job title.
      listRef.current?.focus();
      return;
    }
    if (shown.length === 1) { selectCompany(shown[0].slug); return; }
    if (shown.length === 0) {
      // The query alone decides: one named company opens even while a chip
      // hides its row, so an enabled commit always does something (N6).
      if (queryMatches.length === 1) { selectCompany(queryMatches[0].slug); return; }
      return;
    }
    listRef.current?.focus();
  };
  const listRef = useRef<HTMLUListElement | null>(null);
  // SEARCH-dual-bar-chips (D-477): a Try: preset fills the words and the place it names, nothing else:
  // a company preset leaves the place as the seeker set it (an empty place is never cleared).
  // SEARCH-try-chips (D-758): `Remote roles` opens the real remote-work search instead of q=roles in Remote.
  const applyTry = (chip: (typeof SEARCH_TRY_CHIPS)[number]) => {
    if (chip.href.startsWith("/jobs")) {
      navigate(chip.href);
      return;
    }
    updateQuery(chip.query);
    setExactFor(null);
    setPickedDiscovered(null);
    if (chip.location) {
      updateLocation(chip.location);
      savePreferredLocation(chip.location);
    }
  };

  let directoryBody: ReactNode;
  if (directory.isError) {
    directoryBody = <GoalErrorState className="px-0" title="We couldn’t load companies." body="Check your connection and try again." retry={{ label: "Try again", onClick: () => { void directory.refetch(); } }} />;
  } else if (!companies) {
    directoryBody = <div className="mt-6"><GoalSkeletonRows density="company" count={6} className="px-0" /></div>;
  } else if (shown.length === 0 && searchSpeaks) {
    directoryBody = null;
  } else if (shown.length === 0) {
    directoryBody = (
      <div>
        <GoalEmptyState className="px-0" title="No matching companies yet" body="Try a wider search. If your company is missing, request it and we’ll open the door." action={{ label: "Clear filters", onClick: clearFilters }} />
        {noMatch ? null : <p className="text-g-meta"><Link href="/invite" className="g-hit underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Request a company</Link></p>}
      </div>
    );
  } else {
    directoryBody = (
      <>
        <p data-testid="goal-directory-summary" className="mt-7 text-g-meta text-g-ink-3 max-gdesk:mt-6">
          <GoalNum className="text-g-ink-2">{summary.total}</GoalNum> {summary.total === 1 ? "company" : "companies"}
        </p>
        <ul ref={listRef} tabIndex={-1} aria-label="Companies" className="-mx-2 mt-2 grid max-gdesk:mx-0 focus:outline-none">
          {visibleCompanies.map(item => (
            <GoalCompanyRow
              key={item.slug}
              testId={`goal-company-${item.slug}`}
              name={item.name}
              initials={item.initials}
              functions={item.functions}
              selected={company?.slug === item.slug}
              href={`/explore/${item.slug}`}
              onSelect={() => selectCompany(item.slug)}
            />
          ))}
        </ul>
        {hasMoreCompanies ? (
          <GoalButton
            variant="outline"
            className="mt-3"
            onClick={() => setVisibleCount(visibleCount + DIRECTORY_CHUNK_SIZE)}
          >
            Show more companies
          </GoalButton>
        ) : null}
        <p className="mt-4 text-g-meta text-g-ink-3">No referral is guaranteed.</p>
      </>
    );
  }

  return (
    <GoalAppShell
      active="find"
      pageTitle="Find a referral"
      drawer={company ? (
        <Suspense fallback={null}>
          <ExploreAskDrawer
            company={company}
            open={drawerOpen}
            onOpenChange={closeDrawer}
            onAnother={another}
            controls={askControls}
            initialUrl={askPendingUrl}
            initialJob={askPendingJob}
            preview={companySearch.jobLink}
            onInitialUrlApplied={() => { setAskPendingUrl(null); setAskPendingJob(null); }}
          />
        </Suspense>
      ) : undefined}
    >
      <div data-skipwait-screen="find-a-referral" className="max-w-[696px] px-8 pt-10 pb-8 max-gdesk:px-4 max-gdesk:pt-[max(0px,calc(1.5rem-var(--sw-consent-height,0px)))] max-gdesk:pb-6">
        <h1 className="text-balance text-g-display text-g-ink">Get referred.</h1>
        <p className="mt-2 text-pretty text-g-body text-g-ink-2">Ask a verified employee. Your name and resume stay private until they accept.</p>
        <Suspense fallback={null}><BestBets /></Suspense>
        {/* CLS-explore-front-door (31 Dec 2026, rebased 2 Jan 2027): the results block is NOT here. It
            renders below the search block, because it is null until the search answers and then arrives
            3,920px tall. Rendered here, it inserted four thousand pixels above the block the reader was
            looking at: measured CLS 0.7512 in four identical runs at 390x844, 0.742 in Lighthouse,
            against a 0.1 bar. A 651px block travelled most of a page, which is where the number came from. */}
        {/* CONSENT-first-step-band (D-10002): on a first-visit phone the pinned consent card sits over the Search
            commit at 320x640 and 360x640, so the top spacing collapses by the published band (--sw-consent-height)
            to lift the first step clear on first load, and the block pays the band as its scroll margin and bottom
            padding when it is brought into view; a stored choice (0px band) leaves today's spacing exactly. */}
        <div ref={searchCardRef} className="mt-6 max-gdesk:mt-[max(0px,calc(1.25rem-var(--sw-consent-height,0px)))] max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))] max-gdesk:pb-[var(--sw-consent-height,0px)]">
        <GoalNextStep reason="Search a job title, a company or paste a job link.">
          {/* SEARCH-dual-bar-chips (D-477 (1)(b)): one bordered pill holds the words, a hairline, the place
              field and the one black commit, with the Try: presets under it. D-508 keeps the link-first bar
              on / (Job link first, Search tagged BETA), so this dual bar is /explore's. */}
          <div className="@container mt-3">
          {/* The bar lays out by its own width, not the screen's: in the narrow next-step card a single row left the words
              ~18px (a long search showed "se"), so it stacks like the phone layout until there is room for all three. */}
          {/* EXPLORE-typeahead-overlap: the bar is the panels' positioning context, so the suggestions and the
              confirm card drop below the whole pill (the place field and the Search commit) instead of over the
              place field, which sits directly under the words in the stacked bar. */}
          <div data-testid="search-dual-bar" className="relative flex flex-col rounded-g-control border border-g-control-edge bg-g-surface focus-within:border-g-ink focus-within:shadow-g-focus @3xl:flex-row @3xl:items-stretch">
            <div className="min-w-0 flex-1">
              {typeahead ? (
                <CompanyTypeahead value={query} onChange={updateQuery} search={companySearch} invalidId={invalidMessage ? invalidId : undefined} unlisted={noMatch} onOpen={slug => navigate(`/explore/${slug}`)} onPickDiscovered={discoveredJobs || DISCOVERED_REQUEST_ENABLED ? setPickedDiscovered : undefined} onSubmit={findCompany} />
              ) : (
                <div data-testid="goal-search-input" className="relative">
                  <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-g-ink-3" strokeWidth={1.75} />
                  <input type="search" aria-label="Job title, company or job link" value={query} placeholder="Job title, company or job link" onChange={event => updateQuery(event.target.value)} className="h-12 w-full bg-transparent pl-11 pr-3 text-g-body text-g-ink placeholder:text-g-ink-3" />
                </div>
              )}
            </div>
            {/* D-441: the place field ranks search jobs there first, so it shows only where the
                universal search runs (the typeahead switch). Without it there is nothing to rank. */}
            {typeahead ? (
              <>
                <span aria-hidden="true" className="mx-3 border-t border-g-hairline @3xl:mx-0 @3xl:w-px @3xl:self-stretch @3xl:border-t-0 @3xl:border-l" />
                <div className="flex min-w-0 items-center gap-1 pl-3 pr-2 @3xl:w-[300px] @3xl:shrink-0 @3xl:pl-0 @3xl:pr-1">
                  <MapPin aria-hidden="true" className="size-5 shrink-0 text-g-ink-3" strokeWidth={1.75} />
                  <div className="min-w-0 flex-1">
                    <LocationPicker id={`${locationHelpId}-place`} label="Your location" placeholder="City, country or Remote" describedBy={locationHelpId} value={location} onChange={next => { updateLocation(next); if (!next) savePreferredLocation(""); }} embedded />
                  </div>
                </div>
              </>
            ) : null}
            {!(DISCOVERED_REQUEST_ENABLED && pickedDiscovered) ? (
              <div className="border-t border-g-hairline p-2 @3xl:border-t-0 @3xl:border-l @3xl:p-1.5">
                <GoalButton
                  variant="primary"
                  touch="large"
                  className="w-full @3xl:w-auto @3xl:min-w-[200px] max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]"
                  disabledReason={
                    invalidMessage ?? (!query.trim()
                      ? "Enter a job title, company or job link."
                      : directory.isError
                        ? "Companies could not load. Try again, then search."
                        : !companies
                          ? "Still loading companies."
                          : typeahead && companySearch.status === "loading"
                            ? "Still searching."
                            // A picked worldwide company's own jobs replace the results; the
                            // commit never jumps to another company's keyword match.
                            : discoveredJobs && pickedDiscovered
                              ? `Pick a ${pickedDiscovered.name} job below, or paste a job link on the ask page.`
                              : commitBlockedReason)
                  }
                  onClick={findCompany}
                >
                  Search
                </GoalButton>
              </div>
            ) : null}
          </div>
          </div>
          {invalidMessage ? <p id={invalidId} data-testid="company-search-invalid" role="status" className="mt-3 text-g-meta text-g-ink-2">{invalidMessage}</p> : null}
          {typeahead ? <CompanySearchStatus search={companySearch} unlisted={noMatch} onSearchInstead={setExactFor} /> : null}
          {/* EXPLORE-filters: only once there are words to filter. On first load /explore stays one box -
              a filter row standing over an empty search turns the page into a form. */}
          {typeahead && query.trim() !== "" ? <ExploreJobFilterRow value={jobFilters} onChange={setJobFilters} /> : null}
          {typeahead ? (
            <>
              <p id={locationHelpId} className="mt-2 text-g-meta text-g-ink-3">
                {location.trim() === preferredLocation ? locationSourceHelp(locationSource, Boolean(preferredLocation)) : locationSourceHelp("typed", Boolean(location.trim()))}
              </p>
              {/* D-468/D-514: the browser asks for permission only after this tap; the place found is saved, the position never. */}
              <NearMeButton
                onPlace={label => { updateLocation(label); savePreferredLocation(label, "device"); trackClarityEvent("journey_location_near_me"); }}
                onFallback={() => document.getElementById(`${locationHelpId}-place`)?.focus()}
              />
            </>
          ) : null}
          <div role="group" aria-label="Try a search" data-testid="search-try-chips" className="mt-3 flex flex-wrap items-center gap-2">
            <span aria-hidden="true" className="text-g-meta text-g-ink-3">{SEARCH_TRY_LABEL}</span>
            {SEARCH_TRY_CHIPS.map(chip => (
              <button key={chip.label} type="button" data-testid="search-try-chip" onClick={() => applyTry(chip)} className="g-hit inline-flex h-8 items-center rounded-g-control border border-g-hairline bg-g-surface px-3 text-g-label font-medium text-g-ink-2 transition-colors duration-(--g-dur-hover) ease-g-out hover:bg-g-surface-hover">{chip.label}</button>
            ))}
          </div>
          <SkippyEntry className="mt-3" />
        </GoalNextStep>
        </div>
        {/* CLS-explore-front-door: the search found what it found BELOW the box that asked for it.

            Why here: the results block renders nothing until the search answers, then arrives as a
            section thousands of pixels tall. In its old position above the search block it grew
            upward through the page the reader was on - 0.7512 CLS in four identical runs, 0.742 in
            Lighthouse, a 651px block travelling most of a page. Below the box, growth happens under
            everything painted, so nothing above it can move.

            What this does to the first load: nothing at all. The block is null in both positions
            before a query, so the first paint is the same elements in the same order at the same
            heights - nothing is reserved, nothing is a placeholder, no min-height holds a gap under
            the prompt.

            This also restores SPEC-first-ask A's own order (heading, search box, results, best bets).
            The shipped code had results above the box, which is both the shift and a page that put
            answers before the thing you type into; fixing the shift and matching the spec are the
            same edit. */}
        {discoveredJobs && pickedDiscovered ? <Suspense fallback={null}><DiscoveredCompanyJobs company={pickedDiscovered} /></Suspense> : typeahead && companySearch.status === "ready" ? <Suspense fallback={null}><UniversalSearchResults state={companySearch} onOpenJobLink={openJobLink} onChangeSearch={changeSearch} /></Suspense> : null}
        <p className="mt-3 text-g-meta text-g-ink-3">{FREE_ASKS_CHIP}.</p>
        <div role="group" aria-label="Filter companies" className="mt-4 flex flex-wrap gap-2 max-gdesk:gap-y-3">
          <GoalFilterChip label="All companies" pressed={fn === null} onPressedChange={() => { setFn(null); setVisibleCount(DIRECTORY_CHUNK_SIZE); }} />
          {FILTER_FUNCTIONS.map(item => (
            <GoalFilterChip key={item} label={item} pressed={fn === item} onPressedChange={pressed => { setFn(pressed ? item : null); setVisibleCount(DIRECTORY_CHUNK_SIZE); }} />
          ))}
        </div>
        {/* D-086.mount / D-120000: the browse state only (empty search); renders nothing while the switch is off.
            A function chip filters the directory, not the search, so the list stays mounted under it. */}
        {!query.trim() ? <div className="mt-10"><Suspense fallback={null}><CompanyDemandList /></Suspense></div> : null}
        {directoryBody}
        <section className="mt-10" aria-label="How it goes">
          <h2 className="text-g-heading text-g-ink">How it goes</h2>
          <ol className="mt-3 divide-y divide-g-hairline border-t border-g-hairline">
            {[
              ["Search a job title, a company or paste a job link", "One box takes any of the three, and the results say whether a verified employee is at the company yet."],
              ["Paste the job link and say why you fit", "One link and three short reasons. Your name and resume stay private until an employee accepts."],
              ["A verified employee accepts and refers", "You see their answer in My referrals. No referral is guaranteed."],
            ].map(([title, body], index) => (
              <li key={title} className="flex gap-4 py-4">
                <span aria-hidden="true" className="font-g-mono text-g-meta text-g-ink-3">{`0${index + 1}`}</span>
                <div className="min-w-0">
                  <p className="text-g-label text-g-ink">{title}</p>
                  <p className="mt-0.5 text-g-meta text-g-ink-3">{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </GoalAppShell>
  );
}

// Only the shared schema decides admission. A route refusal does not imply a length problem.
function invalidSearchMessage({ query, invalidReason }: UniversalSearchState): string {
  if (invalidReason !== "too-long") return "We couldn’t use that search. Try a different company name.";
  if (query.length > SEARCH_JOB_LINK_MAX && /^https:\/\//i.test(query)) {
    return `Use a job link with ${SEARCH_JOB_LINK_MAX.toLocaleString("en-US")} characters or fewer.`;
  }
  return `Use ${SEARCH_QUERY_MAX} characters or fewer to search.`;
}

/**
 * Ruling 8 typeahead (switch on only): the combobox pattern over the server's
 * suggestions (at most 10); Enter or a click opens the company door. With no
 * suggestion, the paste-a-link path is the primary action and "Request a
 * company" the quiet link. Loading shows a Searching line; a failed search shows
 * the error state's retry line (the client filter below keeps working). Events
 * carry no query text, and no state reads availability (D-176).
 */
/** Discovered-candidate logo: the server serves a same-origin /company-logo/ path (PERF-explore-company-logos), so the row makes no third-party request; a missing, slow or broken logo degrades to the company's initial, never a broken image. */
function DiscoveredLogo({ name, logoUrl }: { name: string; logoUrl?: string }) {
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const initial = <span aria-hidden="true" data-testid="company-discovery-initial" className="grid size-5 shrink-0 place-items-center rounded-sm bg-g-surface-hover text-[10px] font-semibold text-g-ink-3">{(name.trim().charAt(0) || "?").toUpperCase()}</span>;
  if (!logoUrl || broken) return initial;
  // The initial stays until the logo has actually painted: a slow or hung same-origin
  // request leaves the initial behind, never a blank box; a missing or broken logo
  // errors into the same initial.
  return (
    <span className="relative grid size-5 shrink-0 place-items-center">
      {!loaded && initial}
      <img src={logoUrl} alt="" onLoad={() => setLoaded(true)} onError={() => setBroken(true)} className={loaded ? "size-5 shrink-0 rounded-sm object-contain" : "absolute inset-0 size-5 rounded-sm object-contain opacity-0"} />
    </span>
  );
}

function CompanyTypeahead({ value, onChange, search, invalidId, unlisted, onOpen, onPickDiscovered, onSubmit }: { value: string; onChange(value: string): void; search: UniversalSearchState; invalidId?: string; unlisted: boolean; onOpen(slug: string): void; onPickDiscovered?(company: DiscoveredCompany | null): void; onSubmit?(): void }) {
  const listId = useId();
  const [active, setActive] = useState(-1);
  const [dismissed, setDismissed] = useState(false);
  // A discovered (worldwide, not-in-directory) candidate the seeker picked; it confirms before acting.
  const [confirm, setConfirm] = useState<DiscoveredCompany | null>(null);
  const recordReach = useReachTelemetry();
  const tracked = useRef<string | null>(null);
  const { suggestions, discovered, query } = search;
  // Only Explore knows whether the directory also has no row for the query.
  const noMatch = unlisted;
  // SEARCH-top-employer-first (D-797): merge directory suggestions and discovered companies by match quality.
  const options = orderCompanyOptions(query, suggestions, discovered);
  const open = !dismissed && !confirm && options.length > 0;

  useEffect(() => { setActive(-1); }, [query, suggestions, discovered]);
  useEffect(() => { setConfirm(null); }, [query]);
  // SEARCH-worldwide-company-jobs: the page shows the picked company's jobs while the pick stands.
  useEffect(() => { onPickDiscovered?.(confirm); }, [confirm, onPickDiscovered]);
  useEffect(() => {
    if (!query || tracked.current === query) return;
    if (options.length > 0) { tracked.current = query; trackClarityEvent("journey_company_suggested"); }
    else if (noMatch) { tracked.current = query; trackClarityEvent("journey_company_no_match"); }
  }, [query, options.length, noMatch]);

  const choose = (option: (typeof options)[number]) => {
    if (value.trim()) {
      if (option.kind === "directory") recordReach({ kind: "directory", slug: option.item.slug });
      else if (option.item.reachWitness) recordReach({ kind: "discovered", domain: option.item.domain, witness: option.item.reachWitness });
    }
    if (option.kind === "directory") onOpen(option.item.slug);
    else setConfirm(option.item);
  };
  const optionId = (index: number) => `${listId}-option-${index}`;
  const jobAnswer = search.kind === "job-title" || search.kind === "job-link";
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") { setDismissed(true); setConfirm(null); setActive(-1); return; }
    if (event.key === "Enter") {
      // D-802: an explicit pick wins. Otherwise titles and links use Search, not a suggested company.
      event.preventDefault();
      if (open && active >= 0) choose(options[active]);
      else if (open && !jobAnswer) choose(options[0]);
      else onSubmit?.();
      return;
    }
    if (!open) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setActive(index => Math.min(index + 1, options.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive(index => Math.max(index - 1, 0)); }
  };

  return (
    <div data-testid="goal-search-input">
      {/* EXPLORE-typeahead-overlap: the icon lives in its own relative box; the suggestion panel and the
          confirm card stay outside it, so their absolute top-full anchors to the whole bar (search-dual-bar)
          and drops below the place field and the Search commit instead of covering them. */}
      <div className="relative">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-g-ink-3" strokeWidth={1.75} />
        <input
          type="text"
          role="combobox"
          aria-label="Job title, company or job link"
          aria-autocomplete="list"
          aria-invalid={invalidId ? true : undefined}
          aria-describedby={invalidId}
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && active >= 0 ? optionId(active) : undefined}
          autoComplete="off"
          value={value}
          placeholder="Job title, company or job link"
          onChange={event => { setDismissed(false); onChange(event.target.value); }}
          onKeyDown={onKeyDown}
          className="h-12 w-full bg-transparent pl-11 pr-3 text-g-body text-g-ink placeholder:text-g-ink-3"
        />
      </div>
      {/* SEARCH-dual-bar-chips (D-477): the bar stays one row, so the suggestions and the confirm card drop
          below it as a panel (like the place field's own listbox), never growing the pill. */}
      {open ? (
        <div data-testid="company-suggestions-panel" className="absolute inset-x-0 top-full z-30 mt-1 rounded-g-control border border-g-control-edge bg-g-surface shadow-g-popover">
          <AliasCaption aliasFor={search.aliasFor} className="px-3 pt-2 pb-1" />
          <ul id={listId} role="listbox" aria-label="Company suggestions" className="grid py-1">
            {options.map((option, index) => (
              <li
                key={option.kind === "directory" ? option.item.slug : option.item.domain}
                id={optionId(index)}
                role="option"
                aria-selected={index === active}
                onMouseDown={event => { event.preventDefault(); choose(option); }}
                className={`cursor-pointer px-3 py-2.5 text-g-body text-g-ink max-gdesk:py-3 ${index === active ? "bg-g-surface-hover" : "hover:bg-g-surface-hover"}`}
              >
                {option.kind === "directory" ? (
                  option.item.name
                ) : (
                  <span className="flex items-center gap-2" data-testid="company-discovery-option">
                    <DiscoveredLogo name={option.item.name} logoUrl={option.item.logoUrl} />
                    <span>{option.item.name}</span>
                    <span className="text-g-meta text-g-ink-3">{option.item.domain}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {confirm ? (
        <div data-testid="company-discovery-confirm" className="absolute inset-x-0 top-full z-30 mt-1 grid gap-1 rounded-g-control border border-g-control-edge bg-g-surface p-3 shadow-g-popover">
          <p className="wrap-anywhere text-g-body text-g-ink">{confirm.name} · {confirm.domain}</p>
          {DISCOVERED_REQUEST_ENABLED ? (
            <>
              <p className="text-pretty text-g-meta text-g-ink-3">Request a referral without a job link. It waits for a verified employee who can see it; availability and a referral are not guaranteed.</p>
              <p className="text-pretty text-g-meta text-g-ink-2">{askCostLine({ open: false, balance: null }).line}.</p>
              <GoalButton asChild variant="primary" touch="large" className="mt-2 w-fit max-gdesk:w-full">
                <Link href="/ask" onClick={() => saveDiscoveryHandoff({ name: confirm.name, domain: confirm.domain })}>Request a referral</Link>
              </GoalButton>
            </>
          ) : (
            <>
              <p className="text-pretty text-g-meta text-g-ink-3">{confirm.name} is not in the company directory yet. Paste its job link on the request page, or request this company.</p>
              <Link href="/ask" onClick={() => saveDiscoveryHandoff({ name: confirm.name, domain: confirm.domain })} className="inline-flex min-h-11 items-center text-g-label text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Paste a job link on the ask page</Link>
              <p className="text-g-meta text-g-ink-3"><Link href="/invite" className="inline-flex min-h-11 items-center underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Request this company</Link></p>
            </>
          )}
          <button type="button" onClick={() => setConfirm(null)} className="min-h-11 justify-self-start text-g-meta text-g-ink-3 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Back to results</button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * SEARCH-dual-bar-chips (D-477): the honest lines under /explore's dual bar — the typo correction
 * (D-498), a briefly limited worldwide search, an unavailable job catalog, loading, an error with one
 * retry, invalid input and the no-match path to /ask. Never a company's availability (D-176).
 */
function CompanySearchStatus({ search, unlisted, onSearchInstead }: { search: UniversalSearchState; unlisted: boolean; onSearchInstead(query: string): void }) {
  const { status, query } = search;
  const noMatch = unlisted;
  // SEARCH-board-job-link (D-763): a pasted job link carries itself to /ask?jobUrl=; it never asks the
  // seeker to paste the link they just pasted.
  const noMatchLine = searchNoMatchLine(query, search.kind);
  return (
    <>
      {status === "ready" ? <SearchCorrection query={query} correctedQuery={search.correctedQuery ?? null} didYouMean={search.didYouMean ?? []} onSearchInstead={() => onSearchInstead(query)} /> : null}
      {search.discoveryState === "degraded" && status === "ready" ? (
        <p data-testid="company-discovery-degraded" role="status" className="mt-3 text-g-meta text-g-ink-3">Worldwide company search is briefly limited, so an unlisted company may not appear right now. Directory companies still show, and the ask page accepts a pasted job link.</p>
      ) : null}
      {search.catalogState === "unavailable" && status === "ready" ? (
        <div data-testid="company-search-catalog-unavailable" role="status" className="mt-3 text-g-meta text-g-ink-3">
          <p>Job search is briefly unavailable. Company matches still show.</p>
          <button type="button" onClick={search.retry} className="min-h-11 underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Try again</button>
        </div>
      ) : null}
      {status === "loading" ? (
        <p data-testid="company-search-loading" role="status" aria-busy="true" className="mt-3 text-g-meta text-g-ink-3">Searching companies…</p>
      ) : null}
      {status === "error" ? (
        <GoalErrorState className="px-0 py-3 max-gdesk:px-0" title="We couldn’t search companies." body={search.errorMessage ?? SEARCH_SERVER_ERROR} retry={{ label: "Try again", onClick: search.retry }} />
      ) : null}
      {noMatch ? (
        <div data-testid="company-search-no-match" role="status" className="mt-3 grid gap-1">
          <Link href={noMatchLine.href} onClick={() => saveAskPrefillForHandover(noMatchLine.href)} className="g-hit text-g-label text-g-ink underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">{noMatchLine.label}</Link>
          {noMatchLine.note ? <p className="text-g-meta text-g-ink-3">{noMatchLine.note}</p> : null}
          <p className="text-g-meta text-g-ink-3"><Link href="/invite" className="g-hit underline decoration-g-control-edge underline-offset-[3px] hover:decoration-g-ink">Request a company</Link></p>
        </div>
      ) : null}
    </>
  );
}
