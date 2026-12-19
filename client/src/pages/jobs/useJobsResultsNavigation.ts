import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { JobsResultsFilters } from "@shared/jobsResults";
import { buildJobsResultsSearch, readJobsResultsUrl } from "./jobsResultsClient";

const URL_EVENT = "jobs-results-url";
const subscribe = (notify: () => void) => {
  window.addEventListener("popstate", notify);
  window.addEventListener(URL_EVENT, notify);
  return () => { window.removeEventListener("popstate", notify); window.removeEventListener(URL_EVENT, notify); };
};
const snapshot = () => window.location.search;

function writeUrl(search: string, replace = false) {
  if (search === window.location.search) return;
  if (replace) window.history.replaceState(null, "", `/jobs${search}`);
  else window.history.pushState(null, "", `/jobs${search}`);
  window.dispatchEvent(new Event(URL_EVENT));
}

export function focusJobResult(id: number) {
  // The row's Details button (D-562): the title is the posting link, so focus returns to the control that opened the panel.
  document.getElementById(`jobs-result-details-${id}`)?.focus({ preventScroll: true });
}

/** URL is the single filter/selection/page source; Query's per-filter cache retains loaded pages. */
export function useJobsResultsNavigation() {
  const search = useSyncExternalStore(subscribe, snapshot, () => "");
  const state = useMemo(() => readJobsResultsUrl(search), [search]);
  const modalEntry = useRef<string | null>(null);
  useEffect(() => {
    if (!state.error) writeUrl(buildJobsResultsSearch(state.filters, state.selectedId, state.page), true);
  }, [state]);
  return {
    ...state,
    // A filter or sort change resets to numbered page 1 (D-612); the default-location update passes the page to keep (issue #3449).
    filter: (filters: JobsResultsFilters, replace = false, page = 1) => { modalEntry.current = null; writeUrl(buildJobsResultsSearch(filters, null, page), replace); },
    select: (id: number, phone: boolean) => {
      const next = buildJobsResultsSearch(state.filters, id, state.page);
      if (phone && next !== search) modalEntry.current = next;
      writeUrl(next);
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
