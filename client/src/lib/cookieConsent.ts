// PERF-phone-budget-2500 (issue 2239): the consent helpers live apart from the banner component so
// main.tsx can apply the stored choice at boot without pulling the banner and landing copy into
// the entry bundle. CookieConsent.tsx re-exports these for every existing importer.
import Clarity from "@microsoft/clarity";
import { isClarityActive } from "@/lib/clarity";
import { initMixpanel, optOutMixpanel } from "@/lib/mixpanel";
import { trackLandingView } from "@/lib/journeyEvents";

const STORAGE_KEY = "skipwait:cookie-consent";

export type CookieConsentChoice = "essential" | "all";

function parseChoice(value: string | null): CookieConsentChoice | null {
  return value === "essential" || value === "all" ? value : null;
}

/** The visitor's stored choice; null before they choose or when storage is blocked. */
export function readCookieConsent(): CookieConsentChoice | null {
  try {
    return parseChoice(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

/** Stores the choice on this device and applies it to Clarity. Used by the banner and by Settings > Privacy. */
export function saveCookieConsent(choice: CookieConsentChoice): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Storage blocked (private mode): the choice still applies for this visit.
  }
  applyAnalyticsConsent(choice);
}

/**
 * Optional analytics are the Clarity replay cookies. They are granted only
 * after "Accept all"; until then (and after "Essential only") Clarity is told
 * analytics storage is denied. No-op when Clarity is not configured.
 */
export function applyAnalyticsConsent(choice: CookieConsentChoice | null): void {
  // D-715: Mixpanel is the journey sink. It initialises only on "Accept all"; "Essential only"
  // and a later withdrawal opt the browser out, and no pre-consent event is queued or replayed.
  if (choice === "all") {
    initMixpanel();
    // D-715: the arrival is counted at the moment consent exists, not at mount, because the mount
    // happens while the banner is up and pre-consent events are dropped by design.
    trackLandingView(typeof window === "undefined" ? "/" : window.location.pathname);
  } else optOutMixpanel();
  if (!isClarityActive()) return;
  try {
    Clarity.consentV2({ ad_Storage: "denied", analytics_Storage: choice === "all" ? "granted" : "denied" });
  } catch {
    // Analytics is best-effort; the visitor's choice is still stored.
  }
}
