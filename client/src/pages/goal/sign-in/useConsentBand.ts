// REFER-signin-consent-band: how much of the first screen the pinned cookie notice covers, in px.
//
// The notice publishes that space as `--sw-consent-height` on the document element (CookieConsent.tsx,
// CONSENT-overlap). Some of the band can be paid in plain CSS - a padding or margin of
// `var(--sw-consent-height,0px)` collapses to today's value on its own. One thing cannot: the commit
// dock. `position: sticky` is not a length, so `bottom-[var(--sw-consent-height,0px)]` still sticks at a
// 0px band, and on a short screen where the page already overflows it visibly pulls the commit up when
// there is no notice to clear. Measured at 320x568 on /reset-password with a stored choice: 558-602
// became 524-568. So the dock asks this hook whether a notice is actually there, and only then sticks.
//
// It reads the same custom property the rest of the band uses rather than re-measuring the notice, so
// there is one source for the number; and it watches for the change, because the choice removes the
// band while the page is open and the dock must go back to static then.
import { useEffect, useState } from "react";

const PROPERTY = "--sw-consent-height";

/** The published band in px, or 0 when no notice is covering the page. */
export function readConsentBand(): number {
  if (typeof document === "undefined") return 0;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(PROPERTY).trim();
  const px = Number.parseFloat(raw);
  return Number.isFinite(px) && px > 0 ? px : 0;
}

/**
 * True while a notice covers part of the screen. The dock sticks only then; with no notice the page is
 * laid out exactly as it was before the band existed.
 */
export function useConsentBand(): boolean {
  const [banded, setBanded] = useState(() => readConsentBand() > 0);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const read = () => setBanded(readConsentBand() > 0);
    read();
    // The notice sets and removes the property on the document element as it measures, and again when
    // the visitor chooses. A style-attribute observer catches both without polling.
    const observer = typeof MutationObserver === "undefined" ? undefined
      : new MutationObserver(read);
    observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", read);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", read);
    };
  }, []);
  return banded;
}
