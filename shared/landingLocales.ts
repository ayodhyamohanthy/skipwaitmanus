/**
 * I18N-es-pt-landing: resolve the landing copy for a locale. English is the
 * default and the fallback for any code without a registered twin, never a
 * guess. The English page keeps importing the named exports from
 * shared/landingContent.ts; this resolver exists for locale landings.
 */
import { LANDING_EN, type LandingContent, type LandingLocaleCode } from "./landingContent";
import { LANDING_ES } from "./landingContentEs";
import { LANDING_PT_BR } from "./landingContentPtBr";

const LANDING_LOCALES: Record<LandingLocaleCode, LandingContent> = {
  en: LANDING_EN,
  es: LANDING_ES,
  "pt-BR": LANDING_PT_BR,
};

export function landingContentFor(code: LandingLocaleCode): LandingContent {
  return LANDING_LOCALES[code] ?? LANDING_EN;
}

/** The landing locale a path serves: only exact twin routes, never a guess from a prefix of an English page. */
export function landingLocaleForPath(path: string): LandingLocaleCode {
  if (path === "/es" || path.startsWith("/es/")) return "es";
  if (path === "/pt-br" || path.startsWith("/pt-br/")) return "pt-BR";
  return "en";
}
