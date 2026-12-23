// Status rules for a catalog source, kept free of the database so they can be tested without one.
import type { CatalogSourceRow } from "./sync";

/** A source that failed and then answered again is verified again; anything else keeps the status it had. */
export function statusAfterSuccessfulFetch(status: CatalogSourceRow["status"]): CatalogSourceRow["status"] {
  return status === "failing" ? "verified" : status;
}

/**
 * JOBS-empty-boards (owner, 23 Dec 2026): a source that answers with no postings is not evidence that the employer has
 * no jobs - it is evidence that this board does not carry them. Three consecutive empty reads matches the threshold the
 * jobs watchdog already flags, so the two agree instead of inventing a second number. The source drops to unverified
 * and says why in words; the first posting it yields puts it back, because the rule is about the board, not a
 * punishment.
 */
export const EMPTY_READ_RETIRE_AFTER = 3;
export const EMPTY_READ_REASON = `no postings in ${EMPTY_READ_RETIRE_AFTER} consecutive reads`;

export function statusAfterEmptyReads(zeroReads: number): { retire: boolean; reason: string | null } {
  return zeroReads >= EMPTY_READ_RETIRE_AFTER ? { retire: true, reason: EMPTY_READ_REASON } : { retire: false, reason: null };
}
