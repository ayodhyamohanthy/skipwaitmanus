// D-441: the location a seeker picked on /explore, remembered in this browser only so the
// company pages they open next use it too. Storage is best-effort: blocked storage means
// "no location", never an error. Every reader re-renders when it changes in any tab.
import { useSyncExternalStore } from "react";
import { preferredLocationSchema } from "@shared/jobLocation";

export const PREFERRED_LOCATION_KEY = "skipwait:preferred-location";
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

/** Saves a valid location, or clears it for an empty one. */
export function savePreferredLocation(value: string): void {
  if (typeof window === "undefined") return;
  const parsed = preferredLocationSchema.safeParse(value);
  try {
    if (parsed.success) window.localStorage.setItem(PREFERRED_LOCATION_KEY, parsed.data);
    else window.localStorage.removeItem(PREFERRED_LOCATION_KEY);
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
