// Where a landing that has just replaced the prerendered snapshot leaves the visitor. Shared by the desktop
// landing (GoalLandingV9) and the phone landing (GoalMobileLanding), so the two cannot drift again (BUG-2386).
import { useEffect } from "react";

type LandingWindow = Window & { __swLandingScrollY?: number; __swLandingFragmentDone?: boolean };

/** The element an address fragment names (`#how-it-goes`), or null for none, an unknown id or a malformed escape. */
function fragmentTarget(hash: string): HTMLElement | null {
  if (hash.length < 2) return null;
  try {
    return document.getElementById(decodeURIComponent(hash.slice(1)));
  } catch {
    return null;
  }
}

/**
 * Runs once when a landing mounts.
 *
 * 1. A visitor can scroll the prerendered snapshot while the bundle loads; mounting must not snap them back to
 *    the top. The snapshot's inline script (LANDING_HERO_MIRROR_SCRIPT, scripts/prerender-public-pages.tsx)
 *    tracks the position in window.__swLandingScrollY, and it is put back here.
 * 2. BUG-2386: with no position to put back and the page still at the very top, an address that names a
 *    section (`/#how-it-goes`, `/#fair-rules`) opens on that section. The browser only does this by itself
 *    when the first element carrying the id is on screen and its own scroll starts before the app replaces
 *    the snapshot. The snapshot holds the desktop and the phone landing at once and both carry the section
 *    ids; the desktop copy comes first and is display:none below the gdesk breakpoint, so on a phone the
 *    fragment found nothing to scroll to, every time. On desktop the browser usually wins, but on the live
 *    site about one visit in eight lost that race and stayed on the hero as well. After mount there is one
 *    copy, so the scroll is made here: at once (index.css scrolls smoothly, and an arrival is not a glide);
 *    only from the top, so a page the browser or the visitor already moved is left alone; and once per page
 *    load, so a later remount (a phone turned across the breakpoint) never moves a visitor who scrolled
 *    back up.
 */
export function useLandingArrival(): void {
  useEffect(() => {
    const w = window as LandingWindow;
    const fragmentDone = w.__swLandingFragmentDone === true;
    w.__swLandingFragmentDone = true;
    if (w.__swLandingScrollY) {
      window.scrollTo(0, w.__swLandingScrollY);
      w.__swLandingScrollY = 0;
      return;
    }
    if (fragmentDone || window.scrollY !== 0) return;
    const target = fragmentTarget(window.location.hash);
    if (!target || typeof target.scrollIntoView !== "function") return;
    const root = document.documentElement;
    const smooth = root.style.scrollBehavior;
    root.style.scrollBehavior = "auto";
    target.scrollIntoView();
    root.style.scrollBehavior = smooth;
  }, []);
}
