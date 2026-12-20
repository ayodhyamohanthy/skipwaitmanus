// PERF-jobs-cold-snapshot: the default first page of /api/jobs/results is the one read every visitor makes,
// and the edge cache cannot help the first visitor in a country - there is nothing cached until someone has
// already waited out the container's cold start. This keeps a country-keyed copy of the real first page in D1,
// written by the hourly cron, so a first visitor reads bytes instead of waiting for a container.
//
// The copy is never presented as live: it is used only while it is younger than SNAPSHOT_MAX_AGE_MS, and every
// response that uses it carries its age. A snapshot older than that is ignored and the request falls through
// to the edge cache and then the container, so a stale page can only ever be a page the site chose not to use.

import { canonicalCountryLabel } from "./countryLabels";

export const SNAPSHOT_PATH = "/api/jobs/results";
/**
 * How old a snapshot may be and still answer a request. The cron writes hourly, so this is one interval plus
 * half of the next: a single missed or slow tick degrades to the container for a while rather than serving a
 * page the site would call stale.
 */
export const SNAPSHOT_MAX_AGE_MS = 90 * 60_000;
/** The age of the copy that answered, in seconds, so a reader can see what they got. */
export const SNAPSHOT_AGE_HEADER = "x-snapshot-age-seconds";
export const SNAPSHOT_STORED_AT_HEADER = "x-snapshot-stored-at";
/** Distinguishes a snapshot answer from an edge-cache hit ("hit"/"stale"/"miss") on the same header. */
export const SNAPSHOT_CACHE_LABEL = "snapshot";

/**
 * The D1 key for one country's copy. The build id is part of it so a deploy never serves bytes rendered by
 * the previous release, and "none" is the page with no location at all.
 */
export function snapshotKey(buildId: string, location: string | null): string {
  return `jobs-first|${buildId}|${location ?? "none"}`;
}

/**
 * The countries worth snapshotting, from a comma-separated setting. Only a label the site can actually ask for
 * is accepted, so a typo in configuration cannot create a key nobody will ever read.
 */
export function parseSnapshotCountries(value: string | undefined): string[] {
  if (typeof value !== "string" || value.trim() === "") return [];
  const seen = new Set<string>();
  for (const part of value.split(",")) {
    const country = canonicalCountryLabel(part);
    if (country !== null) seen.add(country);
  }
  return Array.from(seen);
}

/** How old a stored copy is in milliseconds, or null when the timestamp is unusable. */
export function snapshotAge(storedAt: number, nowMs: number): number | null {
  if (!Number.isFinite(storedAt) || storedAt <= 0) return null;
  const age = nowMs - storedAt;
  return Number.isFinite(age) && age >= 0 ? age : null;
}

/** Whether a stored copy may answer a request right now. */
export function snapshotUsable(storedAt: number, nowMs: number): boolean {
  const age = snapshotAge(storedAt, nowMs);
  return age !== null && age < SNAPSHOT_MAX_AGE_MS;
}

/**
 * Headers for a snapshot answer. The page is cacheable for a minute at the edge - short enough that a fresh
 * snapshot replaces it quickly - and the age travels with it so nothing downstream mistakes it for live.
 */
export function snapshotHeaders(storedAt: number, nowMs: number, contentType: string | null): Headers {
  const age = snapshotAge(storedAt, nowMs);
  const headers = new Headers({
    "content-type": contentType ?? "application/json; charset=utf-8",
    "cache-control": "public, max-age=60",
    "x-edge-cache": SNAPSHOT_CACHE_LABEL,
    [SNAPSHOT_STORED_AT_HEADER]: new Date(storedAt).toISOString(),
    [SNAPSHOT_AGE_HEADER]: String(Math.max(0, Math.round((age ?? 0) / 1000))),
  });
  return headers;
}
