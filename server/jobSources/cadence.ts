// JOBS-per-org-cadence (owner, 24 Dec 2026): how often a per-org careers_page board is read.
//
// A per-org board is not an API call. Its reader walks the board's own sitemap and reads every posting page in turn,
// one at a time on the per-org pace (careerRead.ts): Deel's 218 postings measured 219 s end to end, 218 of 218 parsed.
// The catalog sweep has a four-minute pot (JOB_CATALOG_SYNC_BUDGET_MS), so that read is 91% of one sweep, and read
// hourly it would be 87.6 minutes of a host's time a day and would stretch a sweep that takes seconds to 3.7 minutes,
// for a board whose postings change a few times a day. Six hours costs at most six hours plus the sweep phase before
// a new posting appears, and 14.6 minutes of host time a day.
//
// A seeker's freshness does not depend on this interval: opening the company page re-reads a source stale for over
// an hour (jobCatalogRoutes.ts STALE_AFTER_MS), and the page prints the last real read, which a skipped sweep never
// moves.
//
// ONE PER-ORG BOARD PER SWEEP, deliberately. The sweep's budget gates the start of a board, not its completion, so a
// second per-org board in the same lane would start at 219 s and finish around 438 s, past the pot. When a second
// arrives it needs either its own lane (catalogSourceLane in sync.ts) or a longer interval here, decided then on its
// measured read rather than found as a timeout.

/** A per-org board waits this long after its last read, not the hourly rule. */
export const JOB_CATALOG_PER_ORG_REFRESH_MS = 6 * 60 * 60_000;

/** The providers read on JOB_CATALOG_PER_ORG_REFRESH_MS instead of JOB_CATALOG_REFRESH_MS. */
export const JOB_CATALOG_PER_ORG_PROVIDERS = ["careers_page"] as const;

/** True for a provider whose board is read a posting page at a time, so it runs on the six-hour cadence. */
export function isPerOrgCatalogProvider(provider: string | null | undefined): boolean {
  return typeof provider === "string" && (JOB_CATALOG_PER_ORG_PROVIDERS as readonly string[]).includes(provider);
}
