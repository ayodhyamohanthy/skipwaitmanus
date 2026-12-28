// The landing locale code, kept separate from lib/landingLocale.ts (which imports the whole landing copy
// deck) so the cookie banner can pick its locale copy without pulling the deck into every route graph
// (PERF-phone-budget-2500-next). Locale landings provide their code; everywhere else it is English.
import { createContext, useContext } from "react";
import type { CookieLocale } from "@shared/cookieCopy";
import { landingLocaleForPath } from "@shared/landingLocales";

// I18N-consent-locale: `null` is "no provider above me", which is not the same as "English". The
// cookie banner mounts at App level (App.tsx), outside the LandingLocaleProvider that
// LocalizedLanding puts around the /es and /pt-br routes, so with an "en" default the banner asked
// for English copy on both localised pages while the Spanish and Portuguese copy sat unused in
// shared/cookieCopy.ts. The route is the truth: a locale landing serves its own banner copy whether
// or not the provider happens to sit above the banner.
const LandingLocaleContext = createContext<CookieLocale | null>(null);

export const LandingLocaleProvider = LandingLocaleContext.Provider;

export function useLandingLocaleCode(): CookieLocale {
  const provided = useContext(LandingLocaleContext);
  if (provided) return provided;
  return typeof window === "undefined" ? "en" : landingLocaleForPath(window.location.pathname);
}
