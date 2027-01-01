// JOBS-unread-state (owner, 31 Dec 2026): a source row may only read "verified" while a successful read of it is
// recent. The status column records what the sweep decided, not what happened since: a throttle (429) and a refusal
// (403) are recorded by noteFetchFailure without touching the status (D-452 (4)), a pass that never reached the board
// writes nothing at all, and markFetchFailed is only reached once a passing failure is older than the grace window. So
// a board nobody has managed to read for a day still tells a seeker its listing was checked.
//
// Intuit is the case. jobs.intuit.com/search-jobs answers 200 with 585 postings, the shipped reader parses that exact
// body into 15 correct rows, and the row served "verified" with 0 postings and a last good read 26 hours old. The
// board was never the problem; the row was lying about its own state, and a lying row never appears in any alert.
//
// This is a served state, not a stored one. Nothing here writes: the sweep's selection, its retry clocks and its
// status transitions are unchanged, so making a row honest cannot change when it is read. The clock is the same
// twelve hours job-source-visibility measures with (SOURCE_VISIBILITY_VERIFIED_STALE_MS), so the label a page shows
// and the silence a monitor reports cannot disagree. Twelve hours rather than the row's nominal fifty minutes because
// the measured age of a healthy row over ~875 boards on a four-minute budget was p50/p95 3.0h and p99 5.0h: a tighter
// clock would call hundreds of healthy rows stale and the label would be the thing that lies.

/** A verified row with no successful read for this long is served as `stale`. */
export const SOURCE_UNREAD_STALE_MS = 12 * 60 * 60_000;

/**
 * What a page may say about a source. Every stored status passes through unchanged; the only state this module adds is
 * `stale`, a verified row whose last successful read is past the clock. A verified row that has never been fetched
 * keeps `verified` on purpose: the admin proof path reads the board before it creates the row and deliberately does
 * not stamp `lastFetchedAt` (PERF-source-never-synced), so "never stamped" there means "just read", not "never read".
 */
export type SourceReadState = "verified" | "stale" | "unverified" | "failing" | "dead";

export function sourceReadState(
  row: { status: "verified" | "unverified" | "failing" | "dead"; lastFetchedAt?: Date | null },
  now: Date = new Date(),
): SourceReadState {
  if (row.status !== "verified") return row.status;
  const at = row.lastFetchedAt instanceof Date ? row.lastFetchedAt.getTime() : null;
  if (at === null) return "verified";
  return now.getTime() - at > SOURCE_UNREAD_STALE_MS ? "stale" : "verified";
}

/** How long since this row's last successful read, or null when it has never carried one. */
export function sourceUnreadForMs(row: { lastFetchedAt?: Date | null }, now: Date = new Date()): number | null {
  const at = row.lastFetchedAt instanceof Date ? row.lastFetchedAt.getTime() : null;
  return at === null ? null : Math.max(0, now.getTime() - at);
}
