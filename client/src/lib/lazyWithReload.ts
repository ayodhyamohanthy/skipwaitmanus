import { lazy } from "react";
import { isEmptyNamespaceRead, needsReload } from "@/lib/staleChunkError";
// The predicate moved to staleChunkError so the error boundary can ask it without importing this module; the
// re-export keeps the callers that already reach it here working.
export { isEmptyNamespaceRead };

// SENTRY-dec3: a tab opened before a deploy asks for page files the new deploy replaced ("Failed to fetch
// dynamically imported module", 88 events on /referrer-home). The fix is a fresh page, so reload once on its own
// instead of showing "Something went wrong". A second failure inside a minute is a real outage, not a stale tab:
// it reaches the error boundary as before, so the page can never reload in a loop.

// CHUNK-reload-once (owner, 24 Dec 2026): the guard is the tab's session, not a minute. A file the deploy
// really did not serve would reload the page every minute forever under the old window; once per session, the
// second failure reaches the error boundary and stays there, which is what "cannot loop" has to mean.
const RELOAD_KEY = "sw-stale-chunk-reload-at";
/** Clears the in-memory half of the guard. Test-only: the flag is otherwise per page load. */
export function resetStaleChunkGuardForTest(): void {
  reloadedInThisPageAt = 0;
}

export type StaleChunkReloadDeps = {
  readonly now: () => number;
  /** Session storage, or null where the browser refuses it (some private modes). */
  readonly storage: () => Pick<Storage, "getItem" | "setItem"> | null;
  readonly reload: () => void;
  /**
   * BUG-5301: whether the browser reports a connection. A chunk import that fails while offline is the network,
   * not a stale deploy file; reloading then lands on the browser's offline error page and blanks the page.
   */
  readonly online?: () => boolean;
  /** Subscribes to the browser coming back online; returns an unsubscribe function. */
  readonly onOnline?: (callback: () => void) => () => void;
};

const browserOnline = () => typeof navigator === "undefined" || navigator.onLine !== false;
const browserOnOnline = (callback: () => void) => {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener("online", callback, { once: true });
  return () => window.removeEventListener("online", callback);
};

const browserDeps: StaleChunkReloadDeps = {
  now: () => Date.now(),
  storage: () => window.sessionStorage,
  reload: () => window.location.reload(),
  online: browserOnline,
  onOnline: browserOnOnline,
};

/**
 * The in-memory copy of the reload time, for browsers that refuse sessionStorage (some private modes).
 *
 * D-1110: refusing storage used to mean refusing the reload, so a person in a private-mode browser got the error
 * screen for a page file a single reload would have fixed. An in-memory flag cannot survive a navigation, which is
 * why it is the fallback and not the primary - but within one page it is enough to prove a reload has not already
 * happened, and that is all the loop guard needs.
 */
let reloadedInThisPageAt = 0;

/**
 * A stale page file can fail outside a lazy route, and then nothing catches it.
 *
 * SENTRY-chunk-anywhere (owner, 22 Dec 2026, QA on the 22 Dec build): a module whose import failed away from a
 * lazy route left the page blank - #root empty, body text just "Skip to main content", the console repeating a
 * failed dynamic import of DeviceAutoPrompt, no reload and no error screen. `vite:preloadError` only fires for
 * the imports Vite itself preloads, and `lazyWithReload` only covers the routes it wraps, so a failure anywhere
 * else had no recovery at all. This is that recovery: any import failure a window handler sees gets the same one
 * reload, under the same one-per-minute guard.
 */
export function recoverFromStaleChunk(reason: unknown, deps: StaleChunkReloadDeps = browserDeps): boolean {
  if (!needsReload(reason) && !reasonLooksLikeStaleChunk(reason)) return false;
  return reloadOnceForStaleChunk(deps);
}

/** The failure as a browser reports it: an Error, or a message string from a window error event. */
function reasonLooksLikeStaleChunk(reason: unknown): boolean {
  const text = typeof reason === "string" ? reason : reason instanceof Error ? reason.message : "";
  return /dynamically imported module|importing a module script failed|loading chunk [\w-]+ failed|error loading dynamically imported module/i.test(text);
}

/** True once this page has started a stale-chunk reload, so the Sentry event can be tagged as recovered. */
export function staleChunkReloadStarted(): boolean {
  return reloadedInThisPageAt > 0;
}

/**
 * BOUNDARY-diagnostic (owner, 27 Dec 2026): which mechanism spent the tab's one reload, and whether one was spent at
 * all. The guard is one flag shared by the lazy wrapper and the boundary, so a boolean alone collapses three
 * different situations into "spent": the wrapper reloaded and the page came back stale (the edge still served the old
 * file), the boundary reloaded and caught a second error, and a genuine render bug on a tab that happened to reload
 * earlier. Recording who spent it separates them, and costs one extra value read at the same moment as the flag.
 */
export type StaleReloadCause = "wrapper" | "boundary" | "retry";

let reloadedBy: StaleReloadCause | null = null;

/** What the boundary reports: was the reload spent, and by whom. Read once, at the moment the error is caught. */
export function staleChunkReloadSnapshot(): { spent: boolean; by: StaleReloadCause | null } {
  let sessionSpent = reloadedInThisPageAt > 0;
  if (!sessionSpent) {
    try {
      sessionSpent = (browserDeps.storage()?.getItem(RELOAD_KEY) ?? null) !== null;
    } catch {
      sessionSpent = false;
    }
  }
  return { spent: sessionSpent, by: sessionSpent ? reloadedBy : null };
}

/**
 * Starts one reload for a stale page file and returns true, or returns false when this tab session has already
 * had its one. The session flag is the whole guard: a chunk the deploy genuinely does not serve fails again
 * after the reload, and that second failure must reach the error screen rather than reload on a timer.
 */
export function reloadOnceForStaleChunk(deps: StaleChunkReloadDeps = browserDeps, cause: StaleReloadCause = "wrapper"): boolean {
  // BUG-5301: while offline a failed chunk fetch is the network, not a stale page file; a reload would land on
  // the browser's offline error page and blank the page.
  if ((deps.online ?? browserOnline)() === false) return false;
  if (reloadedInThisPageAt > 0) return false;
  try {
    const storage = deps.storage();
    if (storage) {
      if (storage.getItem(RELOAD_KEY) !== null) return false;
      storage.setItem(RELOAD_KEY, String(deps.now()));
    }
  } catch {
    // Storage exists but threw (quota, policy): the in-memory flag below still limits this page to one reload.
  }
  reloadedInThisPageAt = deps.now() || 1;
  reloadedBy = cause;
  deps.reload();
  return true;
}

/**
 * A dynamic import that failed, named where it happened.
 *
 * WEBAPP-4D/4S (30 Dec 2026): five delivery faults in one night surfaced as five different app bugs. A rejected import
 * reached the app as whatever the browser happened to say - and when it said nothing recognisable, the failure was
 * read further down as an undefined property, so the report named the caller's line instead of the missing chunk.
 * This names the failure at the import site, once per page, with the chunk URL when the browser gives one.
 */
export type ChunkImportFailure = Error & { chunkUrl: string | null; importFailed: true };

/** The chunk a failed import names, when the browser names one: Chrome, Safari and Firefox all put the URL in the text. */
const CHUNK_URL_IN_MESSAGE = /(https?:\/\/[^\s"'()]+\.(?:m?js|css))(?:\?[^\s"'()]*)?/i;

/**
 * The failure as an error that says what it is, annotated where it already is.
 *
 * It is the same object the import threw, not a copy: the error boundary that catches it reports that object, and a
 * copy would make its report describe a different error than the one it caught - the boundary's own context lost the
 * chunk, and two objects for one failure is how a count of import failures stops being a count of anything. The
 * message is left exactly as the browser wrote it, because this error can reach the error screen and rewriting what a
 * person reads there would be a copy change smuggled in with a telemetry fix.
 */
export function chunkImportError(error: unknown): ChunkImportFailure {
  const message = error instanceof Error ? error.message : String(error);
  const failure = (error instanceof Error ? error : new Error(message)) as ChunkImportFailure;
  failure.chunkUrl = message.match(CHUNK_URL_IN_MESSAGE)?.[1] ?? null;
  failure.importFailed = true;
  return failure;
}

type ChunkImportReporter = (error: unknown, context?: Record<string, unknown>) => void;
let chunkImportReporter: ChunkImportReporter | null = null;
let reportedChunkImportInThisPage = false;

/**
 * Where a failed import is reported. Registered once by the app shell rather than imported here: this module is in
 * every page's import graph, and pulling the error reporter into it is the weight the predicate in staleChunkError
 * exists to avoid.
 */
export function setChunkImportReporter(reporter: ChunkImportReporter | null): void { chunkImportReporter = reporter }
/** Test-only: forget the reporter and the once-per-page guard. */
export function resetChunkImportReporterForTest(): void { chunkImportReporter = null; reportedChunkImportInThisPage = false }

/**
 * Names a failed import and reports it once per page. A page that fails one import usually fails several as the route
 * loads, and the report that matters is the first one; the reload guard is what stops a loop, not this.
 */
export function reportChunkImportFailure(error: unknown, extra: Record<string, unknown> = {}): ChunkImportFailure {
  const failure = chunkImportError(error);
  if (!reportedChunkImportInThisPage && chunkImportReporter) {
    reportedChunkImportInThisPage = true;
    try { chunkImportReporter(failure, { source: "lazy-import", chunkUrl: failure.chunkUrl, route: typeof location === "undefined" ? "" : location.pathname, ...extra }); } catch { /* reporting never breaks an import */ }
  }
  return failure;
}

/** React.lazy, plus one automatic reload when the page's file is gone after a deploy. */
export function lazyWithReloadUsing(deps: StaleChunkReloadDeps): typeof lazy {
  const online = deps.online ?? browserOnline;
  const onOnline = deps.onOnline ?? browserOnOnline;
  return factory => lazy(() => factory().catch((error: unknown) => {
    // BUG-5301: a failed import while offline is the network, not a stale page file. Reloading then lands on the
    // browser's offline error page, so keep the loading fallback and retry the import once the browser is back.
    if (!online()) {
      return new Promise((resolve, reject) => {
        const unsubscribe = onOnline(() => {
          unsubscribe();
          factory().then(resolve, (retryError: unknown) => {
            if ((needsReload(retryError) || isEmptyNamespaceRead(retryError)) && reloadOnceForStaleChunk(deps)) return;
            reject(reportChunkImportFailure(retryError));
          });
        });
      });
    }
    // While the page reloads, stay on the loading fallback instead of flashing the error screen.
    if ((needsReload(error) || isEmptyNamespaceRead(error)) && reloadOnceForStaleChunk(deps)) return new Promise<never>(() => {});
    // Not a shape the reload can fix: name it here, where the import failed, rather than letting the caller's own
    // line be the only thing a report ever says.
    throw reportChunkImportFailure(error);
  }));
}

export const lazyWithReload: typeof lazy = factory => lazyWithReloadUsing(browserDeps)(factory);
