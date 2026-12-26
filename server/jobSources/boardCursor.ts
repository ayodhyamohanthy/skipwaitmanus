// JOBS-accumulate (owner, 23-24 Dec 2026): a board bigger than one sweep's page budget is read across sweeps, and the
// source row's etag is where that state lives. Two facts share it, and they are different facts:
//
//   cursor:<offset>  a pass is in flight and the next sweep resumes here.
//   pass:<iso>       when the pass that cursor belongs to began (JOBS-absence-by-pass, 24 Dec 2026).
//   done:<epochMs>   a whole pass over the board has landed at least once.
//   cap:<epochMs>    the last pass ended at a provider's ceiling, so no whole board was read (owner, 25 Dec 2026).
//
// They are written together as `cursor:240@pass:2026-12-24T04:00:00.000Z@done:1766551200000` when all hold. Keeping both is the point: a board that
// has been read whole once keeps saying so while the next pass runs, instead of alternating between complete and
// partial every time a new pass starts. "Complete" answers the question a reader is actually asking - has this board
// ever been read in full - and the cursor answers where the pass in flight has reached.
//
// This module owns the format so the route, the store and the readers cannot disagree about it.

export type BoardPass = {
  /** Where a pass in flight resumes, or null when no pass is in flight. */
  resumesAt: number | null;
  /** When the pass in flight began, or null when the row carries no stamp (every whole read, and every row older). */
  passStartedAt: Date | null;
  /** When a whole pass last landed, or null when the board has never been read in full. */
  wholePassAt: number | null;
  /**
   * When a pass last ended at a provider's ceiling, or null when none did. This is its own fact because the row needs it
   * after the cursor is gone: a cleared cursor with nothing else on it reads as "no pass in flight", and the company
   * page turns that into "complete" (JOBS-absence-by-pass, owner, 25 Dec 2026). A board nobody read whole must not be
   * able to say complete by falling silent.
   */
  capAt: number | null;
};

const CURSOR_PATTERN = /(?:^|@)cursor:(\d+)(?:@|$)/;
const PASS_PATTERN = /(?:^|@)pass:([^@]+)(?:@|$)/;
const DONE_PATTERN = /(?:^|@)done:(\d+)(?:@|$)/;
const CAP_PATTERN = /(?:^|@)cap:(\d+)(?:@|$)/;

/** The two facts a stored etag carries. A bare `cursor:<n>` from before this format still parses. */
export function boardPassOf(etag: string | null | undefined): BoardPass {
  const raw = String(etag ?? "").trim();
  const cursor = CURSOR_PATTERN.exec(raw);
  const pass = PASS_PATTERN.exec(raw);
  const done = DONE_PATTERN.exec(raw);
  const cap = CAP_PATTERN.exec(raw);
  const started = pass ? new Date(pass[1]) : null;
  return {
    resumesAt: cursor ? Number(cursor[1]) : null,
    passStartedAt: started && !Number.isNaN(started.getTime()) ? started : null,
    wholePassAt: done ? Number(done[1]) : null,
    capAt: cap ? Number(cap[1]) : null,
  };
}

/** The stored value for a pass state; null when neither fact holds, so the column stays empty rather than invented. */
export function formatBoardPass(pass: BoardPass): string | null {
  const parts: string[] = [];
  if (pass.resumesAt !== null) parts.push(`cursor:${pass.resumesAt}`);
  if (pass.passStartedAt instanceof Date) parts.push(`pass:${pass.passStartedAt.toISOString()}`);
  if (pass.wholePassAt !== null) parts.push(`done:${pass.wholePassAt}`);
  if (pass.capAt !== null) parts.push(`cap:${pass.capAt}`);
  return parts.length > 0 ? parts.join("@") : null;
}

/**
 * When the pass over the board began, carried beside the cursor it belongs to: `cursor:<offset>@pass:<iso>`.
 *
 * JOBS-absence-by-pass (owner, 24 Dec 2026): a partial read cannot prove a posting is gone, and a clock cannot either,
 * because the window would have to be longer than a pass whose length is unknown until it finishes. A pass stamp makes
 * the proof structural: a posting is retired only on the read that completes a pass begun after it was last seen.
 */
export function boardPassStartedAt(etag: string | null | undefined): Date | null {
  return boardPassOf(etag).passStartedAt;
}

/** The value a part-read board stores: where the next sweep resumes, and when this pass over the board began. */
export function boardCursorValue(offset: number, passStartedAt: Date): string {
  const place = Number.isFinite(offset) && offset > 0 ? Math.floor(offset) : 0;
  return formatBoardPass({ resumesAt: place, passStartedAt, wholePassAt: null, capAt: null }) as string;
}

/**
 * Which end of a board a read reached. `end` is the board's own end; `cap` is a provider ceiling (Workday's 2,000), and
 * a pass that stopped there is NOT a pass over the board - a board of exactly the cap is indistinguishable from a
 * truncated one, so closing on `cap` would shed every posting past it.
 */
export type BoardPassEnd = "end" | "cap";

/**
 * What a publication proves about a pass over the board: when that pass began, and whether this read finished it at the
 * board's own end.
 *
 * A read that started partway (the row carried a cursor) and came back with no cursor of its own reached the end of the
 * board, so the pass that began at that cursor's stamp has now been walked end to end. A read that stopped at a cap
 * (`passComplete: "cap"`) completed nothing that may close a posting, and a read from the top completes no resumed pass
 * at all.
 */
export function boardPassCompletion(
  previousEtag: string | null | undefined,
  publication: { notModified: boolean; etag?: string | null; passComplete?: boolean | BoardPassEnd },
): { startedAt: Date | null; completed: boolean } {
  const previous = boardPassOf(previousEtag);
  const resumed = previous.resumesAt !== null;
  const stoppedAtCap = publication.passComplete === "cap";
  const reachedEnd = !publication.notModified && !stoppedAtCap && boardCursorOffset(publication.etag ?? null) === null;
  return { startedAt: previous.passStartedAt, completed: resumed && reachedEnd };
}

/**
 * Where a part-read board left off. Null when no pass is in flight, so a whole read and a validator that is not a
 * cursor both answer null rather than guessing a place.
 */
export function boardCursorOffset(etag: string | null | undefined): number | null {
  return boardPassOf(etag).resumesAt;
}

/** Whether this board has ever been read in full. This is what "complete" means on the company page. */
export function boardReadWholeEver(etag: string | null | undefined): boolean {
  return boardPassOf(etag).wholePassAt !== null;
}

/**
 * Whether the last pass over this board ended at our reader's posting cap (D-1283: the cap is ours, not the provider's).
 * Such a board is not whole: a board of exactly the cap cannot be told from a truncated one. The company page reads
 * this so a cleared cursor cannot become a completeness claim (owner, 25 Dec 2026), and the listing carries it as
 * `passEndedAt: "cap"` (JOBS-workday-count-unobservable, D-1283).
 *
 * A whole pass landing after a cap end is the later pass: both stamps stay on the row, and only the newer one is the
 * last pass. So the cap end counts only while no whole pass has landed since it.
 */
export function boardEndedAtCap(etag: string | null | undefined): boolean {
  const pass = boardPassOf(etag);
  return pass.capAt !== null && (pass.wholePassAt === null || pass.capAt > pass.wholePassAt);
}

/**
 * A source row that carries a resume cursor has a pass in flight: the sweep stopped partway and will carry on next
 * time. Its board publishes the rows it has as it goes, and a posting missing from this slice is evidence of nothing
 * (JOBS-workday, 23 Dec 2026).
 */
export function isPartialBoardCursor(etag: string | null | undefined): boolean {
  return boardCursorOffset(etag) !== null;
}

/**
 * Whether a publication may close a posting it did not return. Only a read that reached the end of the board in one
 * pass may: a part-read slice, and a read that stopped because it already held the top page's ids, could not have seen
 * the posting and so has no evidence against it (JOBS-accumulate, 23 Dec 2026).
 */
export function publicationReadWhole(publication: { notModified: boolean; whole?: boolean }): boolean {
  return publication.notModified || publication.whole !== false;
}
