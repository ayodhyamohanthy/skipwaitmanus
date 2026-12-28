/**
 * One duplicate-key check for every server path.
 *
 * Drizzle 0.45 rethrows each driver error as `DrizzleQueryError`, with the
 * mysql2 error (and its `ER_DUP_ENTRY` / errno 1062) on `.cause`. A check that
 * reads only the top level therefore passes against a bare test-kit error and
 * misses in production, where the intended idempotent answer becomes a 500.
 * Walk the cause chain instead. Five inspected levels is far deeper than any
 * real wrapper; a cycle ends the walk.
 */
const MAX_INSPECTED_LEVELS = 5;

export function isDuplicateKeyError(error: unknown): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let level = 0; level < MAX_INSPECTED_LEVELS; level += 1) {
    if (!current || typeof current !== "object" || seen.has(current)) return false;
    seen.add(current);
    const typed = current as { code?: unknown; errno?: unknown; cause?: unknown };
    if (typed.code === "ER_DUP_ENTRY" || typed.errno === 1062) return true;
    current = typed.cause;
  }
  return false;
}

/**
 * A read that could not establish an answer. It lives here rather than beside the block routes because the database
 * layer throws it too, and blocksRoutes.ts imports getDb from ./db - a class defined there cannot be thrown from here
 * without closing that cycle. blocksRoutes.ts re-exports it, so every existing `instanceof` keeps working.
 */
export class BlockCheckUnavailableError extends Error {
  constructor(message = "Block checks are temporarily unavailable") {
    super(message);
    this.name = "BlockCheckUnavailableError";
  }
}
