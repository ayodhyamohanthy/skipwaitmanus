// JOBS-accumulate (owner, 23 Dec 2026): a board bigger than one sweep's page budget is read across sweeps, and the
// place it stopped is kept in the source's etag as `cursor:<offset>`. Two things are read off that one value, and they
// live here rather than in the sync engine so the route, the store and the readers share one reader: whether the board
// has been read whole, and where the next sweep resumes.

/**
 * Where a part-read board left off. Null when the row carries no cursor, so a whole read and a validator that is not a
 * cursor both answer null rather than guessing a place.
 */
export function boardCursorOffset(etag: string | null | undefined): number | null {
  const match = /^cursor:(\d+)$/.exec(String(etag ?? "").trim());
  return match ? Number(match[1]) : null;
}

/**
 * A source row that carries a resume cursor has not been read whole yet: the sweep stopped partway and will carry on
 * next time. Its board publishes the rows it has as partial rather than complete, and a posting missing from this
 * slice is evidence of nothing (JOBS-workday, 23 Dec 2026).
 */
export function isPartialBoardCursor(etag: string | null | undefined): boolean {
  return boardCursorOffset(etag) !== null;
}

/**
 * Whether a publication may close a posting it did not return. Only a read that reached the end of the board may: a
 * part-read slice, and a read that stopped because it already held the top page's ids, could not have seen the posting
 * and so has no evidence against it (JOBS-accumulate, 23 Dec 2026).
 */
export function publicationReadWhole(publication: { notModified: boolean; whole?: boolean }): boolean {
  return publication.notModified || publication.whole !== false;
}
