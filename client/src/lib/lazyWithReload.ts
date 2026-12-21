import { lazy } from "react";
import { needsReload } from "@/components/app-states/SystemStates";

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

/** Starts one reload for a stale page file and returns true, or returns false when one already ran in the window. */
export function reloadOnceForStaleChunk(deps: StaleChunkReloadDeps = browserDeps): boolean {
  try {
    const storage = deps.storage();
    // Without storage there is no way to know a reload already happened, so never risk a loop.
    if (!storage) return false;
    const last = Number(storage.getItem(RELOAD_KEY));
    if (last > 0 && deps.now() - last < STALE_CHUNK_RELOAD_WINDOW_MS) return false;
    storage.setItem(RELOAD_KEY, String(deps.now()));
  } catch {
    return false;
  }
  deps.reload();
  return true;
}

/** React.lazy, plus one automatic reload when the page's file is gone after a deploy. */
export function lazyWithReloadUsing(deps: StaleChunkReloadDeps): typeof lazy {
  return factory => lazy(() => factory().catch((error: unknown) => {
    // While the page reloads, stay on the loading fallback instead of flashing the error screen.
    if (needsReload(error) && reloadOnceForStaleChunk(deps)) return new Promise<never>(() => {});
    throw error;
  }));
}

export const lazyWithReload: typeof lazy = factory => lazyWithReloadUsing(browserDeps)(factory);
