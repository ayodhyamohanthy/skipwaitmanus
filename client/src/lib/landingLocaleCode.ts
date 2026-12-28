// The landing locale code, kept separate from lib/landingLocale.ts (which imports the whole landing copy
// deck) so the cookie banner can pick its locale copy without pulling the deck into every route graph
// (PERF-phone-budget-2500-next). Locale landings provide their code; everywhere else it is English.
import { createContext, useContext } from "react";
import type { CookieLocale } from "@shared/cookieCopy";

const LandingLocaleContext = createContext<CookieLocale>("en");

export const LandingLocaleProvider = LandingLocaleContext.Provider;

export function useLandingLocaleCode(): CookieLocale {
  return useContext(LandingLocaleContext);
}
