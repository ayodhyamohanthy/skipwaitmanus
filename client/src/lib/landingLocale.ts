/**
 * I18N-es-pt-landing: the landing locale context. Locale landings (/es,
 * /pt-br) wrap their tree in LandingContentProvider; every landing piece reads
 * its copy through useLandingContent, so the prerendered snapshot and the
 * mounted page resolve the same words. Outside a provider the context is
 * English, so the English page and /how-it-works render unchanged.
 */
import { createContext, useContext, useEffect } from "react";
import { LANDING_EN, type LandingContent } from "@shared/landingContent";
import { landingLocaleForPath } from "@shared/landingLocales";

const LandingContentContext = createContext<LandingContent>(LANDING_EN);

export const LandingContentProvider = LandingContentContext.Provider;

export function useLandingContent(): LandingContent {
  return useContext(LandingContentContext);
}

/**
 * D-973: keep the document language in step with the landing route. The prerendered
 * `/es` and `/pt-br` snapshots carry the right `lang`, but the mounted landing must
 * not fall back to English after hydration.
 */
export function useLandingDocumentLang(path?: string): void {
  useEffect(() => {
    if (typeof document === "undefined") return;
    const code = landingLocaleForPath(path ?? window.location.pathname);
    document.documentElement.lang = code;
    document.documentElement.dir = "ltr";
  }, [path]);
}
