// JOBS-accumulate (owner, 23 Dec 2026): a sweep adds what it read and closes nothing it did not read. A board larger
// than the sweep budget is read across sweeps, so a posting missing from one slice is evidence of nothing - retiring it
// would delete exactly the postings the accumulation is meant to keep.
//
// The window has to be longer than ONE FULL PASS over the board, and this is measured, not chosen. Measured on Genpact
// at 22:00Z on 23 Dec 2026, under a build carrying the final-window guard: 1157 postings fell to 1055 because the
// nine-hour window retired rows the walk had not come back around to. A row read in window one is not read again until
// the walk returns, which on a board of Workday's 2,000-posting cap at one window of 120 an hour is seventeen hours.
// A window shorter than a pass therefore retires live postings by construction. Two passes, rounded up to a day and a
// half, gives the walk room to come round twice before anything is called gone.
//
// Kept free of the database so the rule can be tested without one.
export const SWEEP_INTERVAL_MS = 60 * 60_000;
/** Postings one sweep reads from a board on the page budget: six pages of twenty. */
export const SWEEP_WINDOW_POSTINGS = 120;
/** Workday caps a board's own reported total at 2,000, so the longest pass is that cap over one window. */
export const LONGEST_PASS_SWEEPS = Math.ceil(2000 / SWEEP_WINDOW_POSTINGS);
/**
 * Two full passes, rounded up to a day and a half: 36 hours.
 *
 * No longer read by the close filter (JOBS-absence-by-pass, owner, 24 Dec 2026). A partial read now retires a posting
 * only on the read that completes a pass begun after the posting was last seen (boardCursor.ts boardPassCompletion), so
 * no window decides whether a row is closed and no board is too big for the rule. This stays defined for the callers
 * and tests that still name it; it is not the retirement rule any more.
 */
export const ABSENCE_RETIRE_AFTER_MS = 36 * 60 * 60_000;

/** True when an open posting has gone unseen long enough to retire; a row with no last-seen value is never retired. */
export function shouldRetireUnseen(lastSeenAt: Date | null | undefined, now: Date): boolean {
  const seen = lastSeenAt instanceof Date ? lastSeenAt.getTime() : Number.NaN;
  return Number.isFinite(seen) ? now.getTime() - seen >= ABSENCE_RETIRE_AFTER_MS : false;
}
