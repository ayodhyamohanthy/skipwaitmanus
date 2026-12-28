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
            reject(retryError);
          });
        });
      });
    }
    // While the page reloads, stay on the loading fallback instead of flashing the error screen.
    if ((needsReload(error) || isEmptyNamespaceRead(error)) && reloadOnceForStaleChunk(deps)) return new Promise<never>(() => {});
    throw error;
  }));
}

export const lazyWithReload: typeof lazy = factory => lazyWithReloadUsing(browserDeps)(factory);
