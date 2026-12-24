import { lazy } from "react";
import { needsReload } from "@/lib/staleChunkError";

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
  /** Whether the browser has a connection; absent means online (existing callers and tests). */
  readonly online?: () => boolean;
};

const browserDeps: StaleChunkReloadDeps = {
  now: () => Date.now(),
  storage: () => window.sessionStorage,
  reload: () => window.location.reload(),
  online: () => navigator.onLine,
};

/** A chunk that failed without a connection is a network failure, not a stale deploy: never reload for it. */
function isOnline(deps: StaleChunkReloadDeps): boolean {
  return deps.online ? deps.online() : true;
}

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
 * Starts one reload for a stale page file and returns true, or returns false when this tab session has already
 * had its one. The session flag is the whole guard: a chunk the deploy genuinely does not serve fails again
 * after the reload, and that second failure must reach the error screen rather than reload on a timer.
 *
 * BUG-5300: while offline a failed chunk is a network failure, not a stale deploy. Reloading then cannot load
 * anything and lands on the browser's error page (or the offline screen), losing the page and any draft in it,
 * so the guard is not spent and no reload starts until the connection is back.
 */
export function reloadOnceForStaleChunk(deps: StaleChunkReloadDeps = browserDeps): boolean {
  if (!isOnline(deps)) return false;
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
  deps.reload();
  return true;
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
 */
export function isEmptyNamespaceRead(error: unknown): boolean {
  return error instanceof TypeError && /Cannot read properties of undefined \(reading '/.test(error.message);
}

/**
 * A chunk that failed while offline is a network failure, not a stale deploy: wait for the connection and load it
 * again instead of reloading. BUG-5300: a reload while offline lands on the browser's error page (or the offline
 * screen) and loses the page and any draft in it; the deferred install/push chunks load up to 2.5 s after mount,
 * so going offline in that window was enough to blank the composer. Once back online the retry follows the normal
 * rule: one reload for a stale file, otherwise the error reaches the boundary.
 */
function retryWhenOnline<T>(factory: () => Promise<T>, deps: StaleChunkReloadDeps): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const attempt = () => {
      factory().then(resolve, (error: unknown) => {
        if (!needsReload(error) && !isEmptyNamespaceRead(error)) { reject(error); return; }
        if (!isOnline(deps)) { listen(); return; }
        if (reloadOnceForStaleChunk(deps)) return;
        reject(error);
      });
    };
    const listen = () => {
      if (isOnline(deps)) { attempt(); return; }
      if (typeof window === "undefined") { reject(new Error("offline")); return; }
      window.addEventListener("online", attempt, { once: true });
    };
    listen();
  });
}

/** React.lazy, plus one automatic reload when the page's file is gone after a deploy. */
export function lazyWithReloadUsing(deps: StaleChunkReloadDeps): typeof lazy {
  return factory => lazy(() => factory().catch((error: unknown) => {
    if (!needsReload(error) && !isEmptyNamespaceRead(error)) throw error;
    if (!isOnline(deps)) return retryWhenOnline(factory, deps);
    // While the page reloads, stay on the loading fallback instead of flashing the error screen.
    if (reloadOnceForStaleChunk(deps)) return new Promise<never>(() => {});
    throw error;
  }));
}

export const lazyWithReload: typeof lazy = factory => lazyWithReloadUsing(browserDeps)(factory);
