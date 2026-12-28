// PERF-jobs-lighthouse (D-1234, D-1150, D-514): the /jobs edge already ranked a first visit by the connection's
// country and names it in the head. Starting in it before the page first renders lets that render paint the
// ranked list the edge sent, with no GET /api/locations/default, no skeleton and no second read of the list
// (#4818). It is the same place the lookup would return (both read the edge country, and the edge's country
// names match the server's for every code), saved with source "network" and named under the box exactly as
// before, so it is never a hidden filter. A place the seeker chose or cleared, or a link that names a place or
// a job, always wins.
import { preferredLocationSchema } from "@shared/jobLocation";
import { JOBS_LOCATION_DEFAULT_META } from "@shared/locationDefault";
import { readPreferredLocation, readPreferredLocationSource, savePreferredLocation } from "@/lib/preferredLocation";
import { buildJobsResultsSearch, readJobsResultsUrl } from "./jobsResultsClient";

let adopted: string | null = null;

function edgeCountry(): string | null {
  const meta = document.head.querySelector<HTMLMetaElement>(`meta[name="${JOBS_LOCATION_DEFAULT_META}"]`);
  const parsed = preferredLocationSchema.safeParse(meta?.content ?? "");
  return parsed.success ? parsed.data : null;
}

/**
 * Runs once, before the /jobs page first renders (outside React's render, see JobExplorer): saves the edge's
 * country as the seeker's network default and adds it to the address as the ranked place. Returns the country,
 * or null when nothing was adopted and the page keeps today's lookup.
 */
export function adoptEdgeLocationDefault(): string | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  if (!/^\/jobs\/?$/.test(window.location.pathname)) return null;
  const country = edgeCountry();
  if (country === null || readPreferredLocation() !== "" || readPreferredLocationSource() !== null) return null;
  const state = readJobsResultsUrl(window.location.search);
  if (state.error || state.selectedId !== null || state.filters.location !== undefined || state.filters.loc !== undefined) return null;
  savePreferredLocation(country, "network");
  // A browser that cannot store the place keeps today's path rather than a default it cannot remember.
  if (readPreferredLocation() !== country || readPreferredLocationSource() !== "network") return null;
  window.history.replaceState(null, "", `/jobs${buildJobsResultsSearch({ ...state.filters, loc: country }, null, state.page)}`);
  adopted = country;
  return country;
}

/** The country adopted for this page load, so the page names it as the connection's default (D-1122). */
export function adoptedEdgeLocationDefault(): string | null {
  return adopted;
}

export function resetEdgeLocationDefaultForTest(): void {
  adopted = null;
}
