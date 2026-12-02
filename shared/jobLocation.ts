// D-441 (owner, Dec 2 2026): a seeker on /explore picks a location; jobs there are shown first,
// and when there are none, the page says so and shows jobs in other locations. One matcher,
// used by the server's search ranking and by the client's labels, so both agree on "there".
import { z } from "zod";

export const PREFERRED_LOCATION_MAX = 80;

/** The location a seeker typed: trimmed, 1..80 characters. */
export const preferredLocationSchema = z.string().trim().min(1).max(PREFERRED_LOCATION_MAX);

/** Case, accent and punctuation folded to single spaces. */
export function foldLocation(value: string): string {
  return value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

// Common other names for the same place, both ways. Small on purpose: exact place names do the rest.
const ALIAS_GROUPS: readonly (readonly string[])[] = [
  ["bengaluru", "bangalore"],
  ["mumbai", "bombay"],
  ["gurugram", "gurgaon"],
  ["chennai", "madras"],
  ["kolkata", "calcutta"],
  ["new york", "nyc", "new york city"],
  ["san francisco", "sf", "bay area"],
  ["washington dc", "washington d c"],
  ["united states", "usa", "us"],
  ["united kingdom", "uk"],
  ["uae", "united arab emirates"],
];

/** The folded terms that count as this location: what was typed plus its known other names. */
export function locationTerms(location: string): string[] {
  const folded = foldLocation(location);
  if (!folded) return [];
  const group = ALIAS_GROUPS.find(names => names.includes(folded));
  return Array.from(new Set([folded, ...(group ?? [])]));
}

/** True when any of the job's places names the location as whole words ("India" matches "Delhi, India", "US" never matches "Austin"). */
export function jobMatchesLocation(places: readonly string[], location: string): boolean {
  const terms = locationTerms(location);
  if (terms.length === 0) return false;
  return places.some(place => {
    const padded = ` ${foldLocation(place)} `;
    return terms.some(term => padded.includes(` ${term} `));
  });
}

/** A short list the location box suggests; any other place can be typed. */
export const LOCATION_SUGGESTIONS: readonly string[] = [
  "Bengaluru", "Hyderabad", "Mumbai", "Delhi", "Pune", "Chennai", "Gurugram", "Noida", "India",
  "Remote", "San Francisco", "New York", "Seattle", "London", "Dublin", "Berlin", "Singapore", "Tokyo", "Sydney", "Toronto",
];
