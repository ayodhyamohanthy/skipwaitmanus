import { useEffect } from "react";

/**
 * What this page load looked like when the app's code started, and whether the landing has mounted in it yet.
 * `startY` is read here, as the module is evaluated: the browser reads the address's section only after the
 * page has finished parsing, which waits for this script, so a page that has already moved by now was moved by
 * the visitor (or put back by the browser on a reload), never by the browser's jump to a section.
 * Exported so tests can set a page load up; nothing else writes it.
 */
export const landingArrival = { startY: typeof window === "undefined" ? 0 : window.scrollY, opened: false };

/** A reload or a Back/Forward arrival: the browser puts those back where the visitor was, whatever the address names. */
function browserRestoresPlace(): boolean {
  if (typeof window.performance?.getEntriesByType !== "function") return false;
  const [arrival] = window.performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  return arrival?.type === "reload" || arrival?.type === "back_forward";
}

function sectionNamedByAddress(): HTMLElement | null {
  let id = "";
  try { id = decodeURIComponent(window.location.hash.slice(1)); } catch { /* a malformed address names nothing */ }
  return id ? document.getElementById(id) : null;
}

/**
 * Opens the landing where the visitor expects it when the app mounts over the prerendered page (BUG-2386).
 *
 * Measured on live, Dec 9 2026. The prerendered page holds the landing twice, the desktop copy first and the
 * phone copy second, and both carry the ids the header links name. A browser goes to the first element with
 * the id. Below 641px that copy is not displayed, so the browser has nothing to go to, and once the app has
 * replaced the prerendered page nothing reads the address again: a phone opened /#how-it-goes and /#fair-rules
 * at the top of the page. At desktop widths the browser glides to the prerendered copy's section as the app
 * mounts: 22 of 24 plain visits landed and two stayed at the top.
 *
 * So on a fresh arrival that the visitor has not scrolled, the first mount opens on the section the address
 * names: at once, not as a glide, because this is where the page starts. If the page has already moved by then,
 * that is the browser's glide to this same section under way, and it is left to finish: measured in Chromium, a
 * scroll call during that glide does not replace it, it shifts where the glide ends (126px past the section in
 * one run). In every other case the page goes back to the position the prerendered page's inline script last
 * recorded in window.__swLandingScrollY: the visitor's own scroll while the bundle loaded (that scroll call
 * also stops the browser's late glide from pulling them to the section), or the place the browser restored on a
 * reload or Back/Forward. Later mounts in the same page load (a phone turned past 641px, sign-in state
 * settling) never read the address again.
 */
export function useKeepLandingPosition(): void {
  useEffect(() => {
    const w = window as { __swLandingScrollY?: number };
    const recorded = w.__swLandingScrollY ?? 0;
    w.__swLandingScrollY = 0;
    const freshAndUntouched = !landingArrival.opened && landingArrival.startY <= 0 && !browserRestoresPlace();
    landingArrival.opened = true;
    const section = freshAndUntouched ? sectionNamedByAddress() : null;
    if (section) {
      if (!recorded) section.scrollIntoView?.({ behavior: "instant", block: "start" });
      return;
    }
    if (recorded) window.scrollTo({ top: recorded, left: 0, behavior: "instant" });
  }, []);
}
