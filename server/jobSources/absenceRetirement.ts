// JOBS-accumulate (owner, 23 Dec 2026): a sweep adds what it read and closes nothing it did not read. A board larger
// than the sweep budget is read across sweeps, so a posting missing from one slice is evidence of nothing - retiring it
// would delete exactly the postings the accumulation is meant to keep. A posting retires on repeated evidence instead:
// it has not been seen in any read for three quiet sweeps at the D-614 three-hour cadence. Kept free of the database so
// the rule can be tested without one.
// The two numbers live in shared/jobPostingValidity.ts so the edge function can read the same rule when
// it writes a job page's validThrough (SEO-job-posting-required-fields, 24 Dec 2026). Re-exported here so
// every sweep caller keeps importing them from this module.
import { ABSENCE_RETIRE_AFTER_MS, QUIET_SWEEP_MS } from "../../shared/jobPostingValidity";
export { ABSENCE_RETIRE_AFTER_MS, QUIET_SWEEP_MS };

/** True when an open posting has gone unseen long enough to retire; a row with no last-seen value is never retired. */
export function shouldRetireUnseen(lastSeenAt: Date | null | undefined, now: Date): boolean {
  const seen = lastSeenAt instanceof Date ? lastSeenAt.getTime() : Number.NaN;
  return Number.isFinite(seen) ? now.getTime() - seen >= ABSENCE_RETIRE_AFTER_MS : false;
}
