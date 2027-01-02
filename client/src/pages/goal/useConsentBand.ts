// REFER-signedout-gates-consent-band (D-1000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000):
// how much of the first screen the pinned cookie notice covers, in px.
//
// CookieConsent publishes that space as `--sw-consent-height` on the document element's inline style
// (CookieConsent.tsx). A padding or scroll margin of `var(--sw-consent-height,0px)` collapses to today's value
// on its own, but the commit dock's pin cannot: `position: sticky` is not a length, so
// `bottom-[var(--sw-consent-height,0px)]` still sticks at a 0px band and can pull the commit up on a short screen
// where the page already overflows. This hook says whether a notice is covering the page right now, so the dock
// only sticks then and a returning visitor's layout is unchanged.
import { useEffect, useState } from "react";

const PROPERTY = "--sw-consent-height";

/** The published band in px, or 0 when no notice is covering the page. */
export function readConsentBand(): number {
  if (typeof document === "undefined") return 0;
  const raw = document.documentElement.style.getPropertyValue(PROPERTY).trim();
  const px = Number.parseFloat(raw);
  return Number.isFinite(px) && px > 0 ? px : 0;
}

/** True while a notice covers part of the screen; the dock sticks only then. */
export function useConsentBand(): boolean {
  const [banded, setBanded] = useState(() => readConsentBand() > 0);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const read = () => setBanded(readConsentBand() > 0);
    read();
    // The notice sets and removes the property on the document element as it measures, and again when the
    // visitor chooses. A style-attribute observer catches both without polling.
    const observer = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(read);
    observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", read);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", read);
    };
  }, []);
  return banded;
}

/** The clearance every commit control carries when brought into view on its own. */
export const CONSENT_BAND_SCROLL = "max-gdesk:scroll-mb-[calc(0.75rem+var(--sw-consent-height,0px))]";
/** The band as the gate's bottom reserve, giving the page the scroll room the card needs. */
export const CONSENT_BAND_RESERVE = "max-gdesk:pb-[var(--sw-consent-height,0px)]";
/** Pins the commit block above the notice while it covers the page; static (today's layout) when it does not. */
export const CONSENT_BAND_DOCK_STUCK = "max-gdesk:sticky max-gdesk:bottom-[var(--sw-consent-height,0px)] max-gdesk:z-20 max-gdesk:bg-g-canvas";
