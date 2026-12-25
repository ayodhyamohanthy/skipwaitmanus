// SEO-job-posting-required-fields (owner, 24 Dec 2026): `validThrough` on a job page states when
// skipwait.me stops showing the posting, never when the employer's job closes. The catalog stores no
// expiry from any board (drizzle/schema.ts catalogJobs has lastSeenAt and closedAt, no expiresAt), so
// the only date we own is our own absence rule: a posting retires after three quiet sweeps at the D-614
// three-hour cadence. Keep this read as our own window, not the employer's.
//
// Lives in shared/ so the edge function (functions/jobs/[id].ts) and the sweep (server/jobSources) read
// one number. The sweep re-exports these from absenceRetirement.ts so its callers are unchanged.
export const QUIET_SWEEP_MS = 3 * 60 * 60_000;
export const ABSENCE_RETIRE_AFTER_MS = 3 * QUIET_SWEEP_MS;

const timeOf = (value: string | Date | null | undefined): number | null => {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

/**
 * The `validThrough` a JobPosting block may carry: the last time the sweep saw the posting, plus our
 * own retire window, as a full UTC timestamp. Recomputed on every render from the current lastSeenAt,
 * so a posting the sweep keeps seeing keeps moving forward. Never earlier than datePosted.
 *
 * Null when the payload carries no lastSeenAt: a page with no honest date emits no validThrough rather
 * than a guess. Null too when the computed time has already passed - a posting the sweep has not seen
 * for longer than our own window is one we should already have stopped showing, and a validThrough in
 * the past on a page that still lists the role would contradict the page. The page then carries no
 * validThrough instead of a date that reads as expired.
 */
export function jobPostingValidThrough(
  lastSeenAt: string | Date | null | undefined,
  datePosted: string | null | undefined,
  nowMs: number = Date.now(),
): string | null {
  const seen = timeOf(lastSeenAt);
  if (seen === null) return null;
  const posted = timeOf(datePosted);
  const through = posted === null ? seen + ABSENCE_RETIRE_AFTER_MS : Math.max(seen + ABSENCE_RETIRE_AFTER_MS, posted);
  if (!Number.isFinite(through) || through <= nowMs) return null;
  return new Date(through).toISOString();
}
