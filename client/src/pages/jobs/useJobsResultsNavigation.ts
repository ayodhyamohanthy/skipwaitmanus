import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { parseJobPathSegment } from "@shared/jobPath";
import type { JobsResultsFilters } from "@shared/jobsResults";
import { buildJobsResultsSearch, readJobsResultsUrl } from "./jobsResultsClient";

const URL_EVENT = "jobs-results-url";
const subscribe = (notify: () => void) => {
  window.addEventListener("popstate", notify);
  window.addEventListener(URL_EVENT, notify);
  return () => { window.removeEventListener("popstate", notify); window.removeEventListener(URL_EVENT, notify); };
};
const snapshot = () => window.location.search;
const pathnameSnapshot = () => window.location.pathname;

/**
 * SEARCH-job-pages-pages (D-545): `/jobs/<id>-<slug>` is a role's canonical URL and the page the worker
 * server-renders for it. A page mounted there keeps that path and takes its selected role from it.
 * Rewriting the address to /jobs?job=<id> - which the worker then 301s back to the path - is a JS
 * redirect to itself, and it is why Google filed the job sitemap's own URLs as "Page with redirect"
 * and "Crawled - currently not indexed" instead of indexing them.
 */
function jobPathId(pathname: string): number | null {
  const match = /^\/jobs\/([^/]+)\/?$/.exec(pathname);
  if (!match) return null;
  return parseJobPathSegment(match[1])?.id ?? null;
}

/** The path already names the role, so a kept URL carries no `job` parameter. */
export function withoutJobParam(search: string): string {
  const params = new URLSearchParams(search);
  if (!params.has("job")) return search;
  params.delete("job");
  const query = params.toString();
  return query ? `?${query}` : "";
}

function writeUrl(search: string, replace = false, keepPath = false) {
  const path = keepPath ? window.location.pathname : "/jobs";
  const query = keepPath ? withoutJobParam(search) : search;
  if (path === window.location.pathname && query === window.location.search) return;
  if (replace) window.history.replaceState(null, "", `${path}${query}`);
  else window.history.pushState(null, "", `${path}${query}`);
  window.dispatchEvent(new Event(URL_EVENT));
}

/**
 * PERF-jobs-detail-rows (29 Dec 2026): on a phone the result rows are not rendered while a job's sheet is open,
 * so the row a keyboard user came from does not exist at the moment the dialog hands focus back and focus fell to
 * the body. The id is held at module scope, not in the page, because closing the sheet navigates and the page can
 * remount - the same reason this lives beside the navigation state rather than in the page.
 */
let pendingFocusId: number | null = null;

function focusRow(id: number): boolean {
  // The row's Details button (D-562): the title is the posting link, so focus returns to the control that opened the panel.
  const row = document.getElementById(`jobs-result-details-${id}`);
  if (!row) return false;
  row.focus({ preventScroll: true });
  return true;
}

export function focusJobResult(id: number) {
  pendingFocusId = id;
  if (focusRow(id)) pendingFocusId = null;
}

/** URL is the single filter/selection/page source; Query's per-filter cache retains loaded pages. */
export function useJobsResultsNavigation() {
  const search = useSyncExternalStore(subscribe, snapshot, () => "");
  const pathname = useSyncExternalStore(subscribe, pathnameSnapshot, () => "");
  const pathId = jobPathId(pathname);
  const state = useMemo(() => {
    const parsed = readJobsResultsUrl(search);
    // The path names the role when the query does not; a job= in the query still wins.
    if (parsed.error === null && parsed.selectedId === null && pathId !== null) return { ...parsed, selectedId: pathId };
    return parsed;
  }, [search, pathId]);
  const keepPath = pathId !== null && state.selectedId === pathId;
  const modalEntry = useRef<string | null>(null);
  useEffect(() => {
    if (!state.error) writeUrl(buildJobsResultsSearch(state.filters, state.selectedId, state.page), true, keepPath);
  }, [state, keepPath]);
  // Focus returns to the row once it exists again: retried frame by frame after each commit, for about half a
  // second, and dropped if the row never comes back (a close that lands on a page without that row).
  useEffect(() => {
    if (pendingFocusId === null) return;
    const id = pendingFocusId;
    let frames = 0;
    let held = 0;
    let frame = requestAnimationFrame(function attempt() {
      const row = document.getElementById(`jobs-result-details-${id}`);
      // Insist: the dialog's own focus restore can land after the row appears, so a single successful focus is
      // not enough - keep putting focus back until it holds for a few frames.
      if (row) {
        if (document.activeElement !== row) row.focus({ preventScroll: true });
        held = document.activeElement === row ? held + 1 : 0;
        if (held >= 3) { pendingFocusId = null; return; }
      }
      if (frames++ > 45) { pendingFocusId = null; return; }
      frame = requestAnimationFrame(attempt);
    });
    return () => cancelAnimationFrame(frame);
  });
  return {
    ...state,
    // A filter or sort change resets to numbered page 1 (D-612) and belongs to the listing, so it leaves a role's path.
    filter: (filters: JobsResultsFilters, replace = false, page = 1) => { modalEntry.current = null; writeUrl(buildJobsResultsSearch(filters, null, page), replace); },
    select: (id: number, phone: boolean) => {
      const next = buildJobsResultsSearch(state.filters, id, state.page);
      if (phone && next !== search) modalEntry.current = next;
      writeUrl(next, false, keepPath && id === pathId);
    },
    goToPage: (page: number, replace = false) => {
      modalEntry.current = null;
      writeUrl(buildJobsResultsSearch(state.filters, state.selectedId, page), replace);
    },
    close: () => {
      // PERF-jobs-detail-rows: the dialog unmounts with the selection, so its own close-focus hook does not run on
      // this path; the row to return to is recorded here, before the selection clears.
      if (state.selectedId !== null) pendingFocusId = state.selectedId;
      if (modalEntry.current === search) window.history.back();
      else writeUrl(buildJobsResultsSearch(state.filters, null, state.page), true);
    },
  };
}
