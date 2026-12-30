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
 * PERF-snapshot-format-key (owner, 29 Dec 2026): the part of a snapshot key that must change when the stored bytes
 * would no longer be safe to serve, and only then.
 *
 * It used to be the full forty-character `API_RELEASE`. That made every deploy start a new key space, so the
 * hourly warm was orphaned by the next deploy - measured 29 Dec 2026: the seven-country warm at 19:25 was
 * unreachable by 19:40, and with a deploy every ~15 minutes a copy's useful life was one deploy at most. Dropping
 * the release entirely would be worse: a copy rendered by build A could answer build B for up to the ninety-minute
 * window, and if the page shape changed in between that is a rendering bug rather than a stale listing.
 *
 * A format version is the honest middle: it moves only when the page's shape changes, so a copy survives an
 * ordinary deploy, and the freshness window keeps doing the staleness work it already does. Bump this when
 * `jobsListMarkup` or the seed script changes shape.
 */
export const SNAPSHOT_FORMAT = "jobs-first-v1";

/**
 * The D1 key for one country's copy. `format` is `SNAPSHOT_FORMAT`, and "none" is the page with no location at all.
 */
export function snapshotKey(format: string, location: string | null): string {
  return `jobs-first|${format}|${location ?? "none"}`;
}

/**
 * The bytes of a stored body, whatever shape the driver handed back.
 *
 * D1 returns a BLOB column as an ArrayBuffer, but nothing in the contract promises it: a string, a byte array or a
 * plain number array are all shapes a driver can produce. The write path always validates a fresh
 * `response.arrayBuffer()`, so a type mismatch only ever appears on read - where it made `snapshotBodyProblem` see
 * `undefined` for `byteLength`, decode an empty string, fail the JSON parse and reject every copy as "invalid body"
 * while every health signal said the store was fine. Normalising here makes read and write agree on one shape.
 */
export function snapshotBodyBytes(value: unknown): ArrayBuffer | null {
  if (value instanceof ArrayBuffer) return value;
  if (value instanceof Uint8Array) return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength) as ArrayBuffer;
  if (typeof value === "string") return new TextEncoder().encode(value).buffer as ArrayBuffer;
  if (Array.isArray(value) && value.every(n => typeof n === "number")) return new Uint8Array(value).buffer as ArrayBuffer;
  return null;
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

/**
 * PERF-first-api-cold-start (D-1024): the company directory is the /explore first paint's data, session-independent
 * and public. It is one document, so one copy per build answers every visitor; the hourly cron refreshes it and the
 * first visitor after a deploy stores what the container answered. Same freshness window and age headers as the
 * jobs copy: a stale directory is ignored and the request falls through to the container.
 */
export const DIRECTORY_PATH = "/api/companies";
/** The D1 key for the directory copy; keyed by the same format version, for the same reason as the jobs copy. */
export function directorySnapshotKey(format: string): string {
  return `directory|${format}`;
}
/** True only for the plain directory read: GET /api/companies with no query. */
export function isDirectorySnapshotRequest(url: URL): boolean {
  return url.pathname === DIRECTORY_PATH && url.search === "";
}
/** The edge cache key for the directory copy, the same shape as the jobs key so two builds never share an entry. */
export function directoryEdgeCacheKey(buildId: string): Request {
  return new Request(`https://skipwait.me/__edge-cache${DIRECTORY_PATH}?build=${encodeURIComponent(buildId)}`, { method: "GET" });
}
