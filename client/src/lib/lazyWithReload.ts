import { lazy } from "react";
import { needsReload } from "@/lib/staleChunkError";

// SENTRY-dec3: a tab opened before a deploy asks for page files the new deploy replaced ("Failed to fetch
// dynamically imported module", 88 events on /referrer-home). The fix is a fresh page, so reload once on its own
// instead of showing "Something went wrong". A second failure inside a minute is a real outage, not a stale tab:
// it reaches the error boundary as before, so the page can never reload in a loop.

const RELOAD_KEY = "sw-stale-chunk-reload-at";
export const STALE_CHUNK_RELOAD_WINDOW_MS = 60_000;

export type StaleChunkReloadDeps = {
  readonly now: () => number;
  /** Session storage, or null where the browser refuses it (some private modes). */
  readonly storage: () => Pick<Storage, "getItem" | "setItem"> | null;
  readonly reload: () => void;
};

const browserDeps: StaleChunkReloadDeps = {
  now: () => Date.now(),
  storage: () => window.sessionStorage,
  reload: () => window.location.reload(),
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

/** Starts one reload for a stale page file and returns true, or returns false when one already ran in the window. */
export function reloadOnceForStaleChunk(deps: StaleChunkReloadDeps = browserDeps): boolean {
  const now = deps.now();
  try {
    const storage = deps.storage();
    if (storage) {
      const last = Number(storage.getItem(RELOAD_KEY));
      if (last > 0 && now - last < STALE_CHUNK_RELOAD_WINDOW_MS) return false;
      storage.setItem(RELOAD_KEY, String(now));
    } else {
      // No storage: the in-memory flag is the only proof available, and it is enough for one reload per page.
      if (reloadedInThisPageAt > 0 && now - reloadedInThisPageAt < STALE_CHUNK_RELOAD_WINDOW_MS) return false;
    }
  } catch {
    // Storage exists but threw (quota, policy). The in-memory flag still guards the loop.
    if (reloadedInThisPageAt > 0 && now - reloadedInThisPageAt < STALE_CHUNK_RELOAD_WINDOW_MS) return false;
  }
  reloadedInThisPageAt = now;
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

/** React.lazy, plus one automatic reload when the page's file is gone after a deploy. */
export function lazyWithReloadUsing(deps: StaleChunkReloadDeps): typeof lazy {
  return factory => lazy(() => factory().catch((error: unknown) => {
    // While the page reloads, stay on the loading fallback instead of flashing the error screen.
    if ((needsReload(error) || isEmptyNamespaceRead(error)) && reloadOnceForStaleChunk(deps)) return new Promise<never>(() => {});
    throw error;
  }));
}

export const lazyWithReload: typeof lazy = factory => lazyWithReloadUsing(browserDeps)(factory);
