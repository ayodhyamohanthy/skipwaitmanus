// D-441 (owner, Dec 2 2026): a seeker on /explore picks a location; jobs there are shown first,
// and when there are none, the page says so and shows jobs in other locations. One matcher,
// used by the server's search ranking and by the client's labels, so both agree on "there".
import { z } from "zod";

export const PREFERRED_LOCATION_MAX = 200;

/** The location a seeker typed or selected: trimmed, 1..200 characters. */
export const preferredLocationSchema = z.string().trim().min(1).max(PREFERRED_LOCATION_MAX);

// Keep native-script letters, numbers and marks; punctuation and Unicode spacing separate words.
const LOCATION_SEPARATORS = new RegExp("[^\\p{L}\\p{N}\\p{M}]+", "gu");

/** Case and accents folded, with punctuation and spacing collapsed without erasing Unicode names. */
export function foldLocation(value: string): string {
  return value.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(LOCATION_SEPARATORS, " ").trim();
}

// What boards send when they have no place at all ("N/A", "LOCATION", "TBD"). Dropped at sync and never shown as a
// job's location; shared by the server's sync filter and the company page and ask drawer's rawLocation fallback (D-842).
const PLACEHOLDERS = new Set(["location", "locations", "tbd", "tba", "n a", "na", "none", "null", "undefined",
  "unknown", "not specified", "unspecified", "to be determined", "to be announced"]);

/** True when a source location is a placeholder rather than a place, or is blank. */
export function isPlaceholderLocation(value: string): boolean {
  const folded = foldLocation(value);
  return !folded || PLACEHOLDERS.has(folded);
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
  ["united states", "usa", "us", "america"],
  ["united kingdom", "uk", "britain"],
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

// Places a search phrase may end with ("software engineer bengaluru", "designer in london"): the alias names
// and the suggestions only, so an ordinary word is never taken for a place. Two-letter names ("us", "uk",
// "sf") count only after "in", never bare.
const KNOWN_PLACES: ReadonlySet<string> = new Set([...ALIAS_GROUPS.flat(), ...LOCATION_SUGGESTIONS.map(foldLocation)]);
const MAX_PLACE_WORDS = 3;

/**
 * D-441 for one-box searches: a phrase that ends with a known place is split into what to search (the
 * person's own words) and where, so "software engineer bengaluru" finds engineers in Bengaluru instead of
 * nothing. Null when the phrase does not end with a known place or nothing would be left to search.
 */
export function splitTrailingLocation(phrase: string): { query: string; location: string } | null {
  const tokens = phrase.trim().split(/\s+/).filter(Boolean);
  for (let size = Math.min(MAX_PLACE_WORDS, tokens.length - 1); size >= 1; size -= 1) {
    const place = foldLocation(tokens.slice(-size).join(" "));
    if (!KNOWN_PLACES.has(place)) continue;
    let rest = tokens.slice(0, -size);
    const afterIn = foldLocation(rest[rest.length - 1] ?? "") === "in";
    if (afterIn) rest = rest.slice(0, -1);
    if (place.length <= 2 && !afterIn) continue;
    const query = rest.join(" ").replace(/[,\s]+$/, "");
    if (!foldLocation(query)) return null;
    return { query, location: place };
  }
  return null;
}
