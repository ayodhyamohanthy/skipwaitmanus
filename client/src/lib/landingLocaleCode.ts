// The landing locale code, kept separate from lib/landingLocale.ts (which imports the whole landing copy
// deck) so the cookie banner can pick its locale copy without pulling the deck into every route graph
// (PERF-phone-budget-2500-next). Locale landings provide their code; everywhere else it is English.
import { createContext, useContext } from "react";
import type { CookieLocale } from "@shared/cookieCopy";

// I18N-consent-locale: `null` is "no provider above me", which is not the same as "English". The
// cookie banner mounts at App level (App.tsx), outside the LandingLocaleProvider that
// LocalizedLanding puts around the /es and /pt-br routes, so with an "en" default the banner asked
// for English copy on both localised pages while the Spanish and Portuguese copy sat unused in
// shared/cookieCopy.ts. The route is the truth: a locale landing serves its own banner copy whether
// or not the provider happens to sit above the banner.
const LandingLocaleContext = createContext<CookieLocale | null>(null);

export const LandingLocaleProvider = LandingLocaleContext.Provider;

/**
 * The locale a path serves: two lines rather than an import of `landingLocaleForPath`, because that
 * module pulls the whole landing copy deck in with it, and not dragging the deck into every route graph
 * is the reason this file exists (PERF-phone-budget-2500-next). Same exact-twin rule as that function,
 * never a guess from a prefix of an English page.
 */
function localeForPath(path: string): CookieLocale {
  if (path === "/es" || path.startsWith("/es/")) return "es";
  if (path === "/pt-br" || path.startsWith("/pt-br/")) return "pt-BR";
  return "en";
}

export function useLandingLocaleCode(): CookieLocale {
  const provided = useContext(LandingLocaleContext);
  if (provided) return provided;
  return typeof window === "undefined" ? "en" : localeForPath(window.location.pathname);
}
