// D-514/D-1122: a seeker who has never chosen a location sees jobs in their own country first. The country
// comes from the connection (Cloudflare's edge country, read by our server), is saved like a typed place with
// source "network", and is named under the box so it is never a hidden filter. A chosen place filters the
// list (location); a guessed place only ranks it (loc, locDefault=1) and the rest stays listed. A box the
// seeker emptied stays empty: "cleared" is remembered and never refilled.
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { defaultLocationResponseSchema, type DefaultLocationResponse } from "@shared/locationDefault";
import { savePreferredLocation, usePreferredLocation, usePreferredLocationSource } from "./preferredLocation";
import { takePrefetchedExplore } from "./explorePrefetch";
import { withTimeBound } from "@/lib/abortSignals";

export const LOCATION_DEFAULT_QUERY_KEY = ["location-default"] as const;

/** A slow lookup never holds a page: after this, the page shows jobs everywhere. */
export const LOCATION_DEFAULT_TIMEOUT_MS = 2500;

// BUG-3227: the bounded lookup is optional, so a timeout, abort, failed response or malformed body
// settles as "no default" (a successful query with no place). Throwing here cached a TimeoutError
// that main.tsx logged as "[API Query Error] TimeoutError: signal timed out" on /explore.
async function fetchLocationDefault(signal: AbortSignal): Promise<DefaultLocationResponse> {
  const prefetched = takePrefetchedExplore("location");
  // WEBAPP-61 (24 Dec 2026): the guard this replaces dropped the deadline entirely on Safari before 17.4,
  // which silently unbound the lookup on exactly the phones that needed the bound. withTimeBound keeps it.
  const bound = withTimeBound(LOCATION_DEFAULT_TIMEOUT_MS, signal);
  try {
    const response = prefetched
      ? await Promise.race([prefetched, new Promise<null>(resolve => setTimeout(() => resolve(null), LOCATION_DEFAULT_TIMEOUT_MS))])
      : await fetch("/api/locations/default", { signal: bound.signal, credentials: "same-origin" });
    if (!response || !response.ok) return { place: null };
    const parsed = defaultLocationResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data : { place: null };
  } catch {
    return { place: null };
  } finally {
    bound.done();
  }
}

/** Returns the saved location, filling it once from the visitor's country when nothing was ever chosen. */
export function useDefaultedPreferredLocation(): string {
  return useDefaultedPreferredLocationState().location;
}

/**
 * The same, plus `settling`: true while the country lookup is still out, so a page can wait for it
 * instead of first showing jobs everywhere and then jumping to the country (bounded by the timeout).
 */
export function useDefaultedPreferredLocationState(): { location: string; settling: boolean } {
  const saved = usePreferredLocation();
  const source = usePreferredLocationSource();
  const needsDefault = !saved && source === null;
  const query = useQuery({
    queryKey: LOCATION_DEFAULT_QUERY_KEY,
    queryFn: ({ signal }) => fetchLocationDefault(signal),
    enabled: needsDefault,
    staleTime: Infinity,
    gcTime: Infinity,
    // Optional: a failed lookup leaves the box empty (jobs everywhere), never an error,
    // and is asked once per page load, not again on every component that mounts.
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const place = query.data?.place ?? null;
  useEffect(() => {
    if (needsDefault && place) savePreferredLocation(place.label, "network");
  }, [needsDefault, place]);
  const settling = needsDefault && (query.fetchStatus === "fetching" || (query.isPending && query.fetchStatus !== "paused") || Boolean(place));
  return { location: saved, settling };
}
