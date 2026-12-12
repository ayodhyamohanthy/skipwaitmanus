// D-514: a seeker who has never chosen a location sees jobs in their own country first. The country comes
// from the connection (Cloudflare's edge country, read by our server), is saved like a typed place with
// source "network", and is named under the box so it is never a hidden filter. A box the seeker emptied
// stays empty: "cleared" is remembered and never refilled.
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { defaultLocationResponseSchema } from "@shared/locationDefault";
import { savePreferredLocation, usePreferredLocation, usePreferredLocationSource } from "./preferredLocation";

export const LOCATION_DEFAULT_QUERY_KEY = ["location-default"] as const;

async function fetchLocationDefault(signal: AbortSignal) {
  const response = await fetch("/api/locations/default", { signal, credentials: "same-origin" });
  if (!response.ok) throw new Error("location default unavailable");
  return defaultLocationResponseSchema.parse(await response.json());
}

/** Returns the saved location, filling it once from the visitor's country when nothing was ever chosen. */
export function useDefaultedPreferredLocation(): string {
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
  return saved;
}
