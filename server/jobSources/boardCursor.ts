// JOBS-accumulate (owner, 23-24 Dec 2026): a board bigger than one sweep's page budget is read across sweeps, and the
// source row's etag is where that state lives. Two facts share it, and they are different facts:
//
//   cursor:<offset>  a pass is in flight and the next sweep resumes here.
//   done:<epochMs>   a whole pass over the board has landed at least once.
//
// They are written together as `cursor:240@done:1766551200000` when both hold. Keeping both is the point: a board that
// has been read whole once keeps saying so while the next pass runs, instead of alternating between complete and
// partial every time a new pass starts. "Complete" answers the question a reader is actually asking - has this board
// ever been read in full - and the cursor answers where the pass in flight has reached.
//
// This module owns the format so the route, the store and the readers cannot disagree about it.

export type BoardPass = {
  /** Where a pass in flight resumes, or null when no pass is in flight. */
  resumesAt: number | null;
  /** When a whole pass last landed, or null when the board has never been read in full. */
  wholePassAt: number | null;
};

const CURSOR_PATTERN = /(?:^|@)cursor:(\d+)(?:@|$)/;
const DONE_PATTERN = /(?:^|@)done:(\d+)(?:@|$)/;

/** The two facts a stored etag carries. A bare `cursor:<n>` from before this format still parses. */
export function boardPassOf(etag: string | null | undefined): BoardPass {
  const raw = String(etag ?? "").trim();
  const cursor = CURSOR_PATTERN.exec(raw);
  const done = DONE_PATTERN.exec(raw);
  return {
    resumesAt: cursor ? Number(cursor[1]) : null,
    wholePassAt: done ? Number(done[1]) : null,
  };
}

/** The stored value for a pass state; null when neither fact holds, so the column stays empty rather than invented. */
export function formatBoardPass(pass: BoardPass): string | null {
  const parts: string[] = [];
  if (pass.resumesAt !== null) parts.push(`cursor:${pass.resumesAt}`);
  if (pass.wholePassAt !== null) parts.push(`done:${pass.wholePassAt}`);
  return parts.length > 0 ? parts.join("@") : null;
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
