// A page file the deploy replaced fails as a chunk-load error. This predicate lives on its own so that
// lib/lazyWithReload can ask the question without pulling components/app-states/SystemStates into every page's import
// graph: on 22 Dec that import path made 63 goal-page boundary assertions fail, because pages reach _core/auth and
// auth reaches lazyWithReload. SystemStates re-exports it, so the error screen and the reload share one definition.

const CHUNK_LOAD_FAILURE = /dynamically imported module|importing a module script failed|loading chunk [\w-]+ failed/i;

/** True when the error is a page file the current deploy no longer serves. */
export function needsReload(error: unknown): boolean {
  return error instanceof Error && (error.name === "ChunkLoadError" || CHUNK_LOAD_FAILURE.test(error.message));
}

/**
 * A module whose namespace came back empty.
 *
 * SENTRY-empty-namespace (owner, 22 Dec 2026, QA on the 390 signed-out walk): the console carried
 * "TypeError: Cannot read properties of undefined (reading 'DeviceAutoPrompt')" once per load while every asset
 * returned 200 - the import resolved with an empty namespace after a deploy, so the caller's
 * `.then(module => module.DeviceAutoPrompt)` read a property of undefined. That is a stale page file wearing a
 * TypeError's clothes: the module graph is poisoned and one reload fixes it, which is exactly what a reload does
 * for the "Failed to fetch" shape. A genuine bug in a module's own top-level code reaches the same catch, so it
 * costs one reload and then the error screen - the same trade the fetch shape already makes.
 *
 * SENTRY-stale-entry (27 Dec 2026, WEBAPP-7B on /conversation/386): the same read also happens at render, not
 * only inside a lazy import - an old entry bundle kept answering 200 after a deploy and a page running it read
 * PreAcceptQuestionPanel off an undefined module. The boundary asks this same question so that shape reaches the
 * same reload instead of sitting on the error screen; the predicate lives here so both callers share one
 * definition and the boundary does not pull the lazy wrapper into its import graph.
 */
export function isEmptyNamespaceRead(error: unknown): boolean {
  return error instanceof TypeError && /Cannot read properties of undefined \(reading '/.test(error.message);
}
