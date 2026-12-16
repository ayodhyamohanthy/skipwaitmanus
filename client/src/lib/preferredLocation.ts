// D-441: the location a seeker picked on /explore, remembered in this browser only so the
// company pages they open next use it too. Storage is best-effort: blocked storage means
// "no location", never an error. Every reader re-renders when it changes in any tab.
import { useSyncExternalStore } from "react";
import { preferredLocationSchema } from "@shared/jobLocation";
import { locationSourceSchema, type LocationSource } from "@shared/locationDefault";

export const PREFERRED_LOCATION_KEY = "skipwait:preferred-location";
/** D-514: where the saved location came from ("typed", "network", "device") or "cleared" by the seeker. */
export const PREFERRED_LOCATION_SOURCE_KEY = "skipwait:preferred-location-source";
const CHANGE_EVENT = "skipwait:preferred-location-change";

export function readPreferredLocation(): string {
  if (typeof window === "undefined") return "";
  try {
    const parsed = preferredLocationSchema.safeParse(window.localStorage.getItem(PREFERRED_LOCATION_KEY) ?? "");
    return parsed.success ? parsed.data : "";
  } catch {
    return "";
  }
}

export function readPreferredLocationSource(): LocationSource | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed = locationSourceSchema.safeParse(window.localStorage.getItem(PREFERRED_LOCATION_SOURCE_KEY));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Saves a valid location with where it came from, or clears it for an empty one. A clear is
 * remembered as "cleared", so the country default (D-514) never refills a box the seeker emptied.
 */
export function savePreferredLocation(value: string, source: Exclude<LocationSource, "cleared"> = "typed"): void {
  if (typeof window === "undefined") return;
  const parsed = preferredLocationSchema.safeParse(value);
  try {
    if (parsed.success) {
      window.localStorage.setItem(PREFERRED_LOCATION_KEY, parsed.data);
      window.localStorage.setItem(PREFERRED_LOCATION_SOURCE_KEY, source);
    } else {
      window.localStorage.removeItem(PREFERRED_LOCATION_KEY);
      window.localStorage.setItem(PREFERRED_LOCATION_SOURCE_KEY, "cleared");
    }
  } catch {
    // Private modes can refuse storage; the choice then lasts for this page only.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => { window.removeEventListener(CHANGE_EVENT, onChange); window.removeEventListener("storage", onChange); };
}

export function usePreferredLocation(): string {
  return useSyncExternalStore(subscribe, readPreferredLocation, () => "");
}

export function usePreferredLocationSource(): LocationSource | null {
  return useSyncExternalStore(subscribe, readPreferredLocationSource, () => null);
}
