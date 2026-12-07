/**
 * I18N-es-pt-landing: the landing locale context. Locale landings (/es,
 * /pt-br) wrap their tree in LandingContentProvider; every landing piece reads
 * its copy through useLandingContent, so the prerendered snapshot and the
 * mounted page resolve the same words. Outside a provider the context is
 * English, so the English page and /how-it-works render unchanged.
 */
import { createContext, useContext } from "react";
import { LANDING_EN, type LandingContent } from "@shared/landingContent";

const LandingContentContext = createContext<LandingContent>(LANDING_EN);

export const LandingContentProvider = LandingContentContext.Provider;

export function useLandingContent(): LandingContent {
  return useContext(LandingContentContext);
}
