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

export function focusJobResult(id: number) {
  // The row's Details button (D-562): the title is the posting link, so focus returns to the control that opened the panel.
  document.getElementById(`jobs-result-details-${id}`)?.focus({ preventScroll: true });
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
      if (modalEntry.current === search) window.history.back();
      else writeUrl(buildJobsResultsSearch(state.filters, null, state.page), true);
    },
  };
}
