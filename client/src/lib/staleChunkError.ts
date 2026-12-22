// A page file the deploy replaced fails as a chunk-load error. This predicate lives on its own so that
// lib/lazyWithReload can ask the question without pulling components/app-states/SystemStates into every page's import
// graph: on 22 Dec that import path made 63 goal-page boundary assertions fail, because pages reach _core/auth and
// auth reaches lazyWithReload. SystemStates re-exports it, so the error screen and the reload share one definition.

const CHUNK_LOAD_FAILURE = /dynamically imported module|importing a module script failed|loading chunk [\w-]+ failed/i;

/** True when the error is a page file the current deploy no longer serves. */
export function needsReload(error: unknown): boolean {
  return error instanceof Error && (error.name === "ChunkLoadError" || CHUNK_LOAD_FAILURE.test(error.message));
}
