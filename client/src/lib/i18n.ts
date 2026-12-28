// D-093 "measure first": the client language store and the translating hook.
// PERF-phone-budget-2500-next: the language state lives in ./i18nStore without the copy catalogue, so the
// entry bundle does not carry the English deck and the locale files; this module keeps the public surface
// and adds useT, which imports the catalogue for the screens that translate.
import { useCallback, useEffect } from "react";
import { LANGUAGES, type LanguageCode } from "../../../shared/languages";
import { translate, type TranslateParams } from "../../../shared/i18n/catalog";
import { loadLanguageFont } from "./languageFont";
import { hasChosenLanguage, useLanguage } from "./i18nStore";
import { publicRoute } from "@shared/publicRoutes";
import { desiredDocumentLang } from "./documentLanguage";

export {
  LANGUAGE_STORAGE_KEY,
  UNTRANSLATED_UI_LANGUAGES,
  getLanguage,
  selectableLanguages,
  setLanguage,
  useLanguage,
} from "./i18nStore";

const dirOf = (code: LanguageCode) => LANGUAGES.find(entry => entry.code === code)?.dir ?? "ltr";

/**
 * I18N-lang-hydration (owner, 26 Dec 2026): the language the document declares. The server sends lang="es" and
 * lang="pt-BR" on the locale landings, and hydration reset both to "en" because the store's default is English and
 * the effect wrote it unconditionally - a screen reader on the Spanish page announced it as English. A route's own
 * language therefore wins unless the person has chosen one on this device.
 */
export function documentLangFor(path: string, storeLanguage: LanguageCode): string {
  const routeLang = publicRoute(path)?.lang;
  if (!routeLang || routeLang === storeLanguage) return storeLanguage;
  return hasChosenLanguage() ? storeLanguage : routeLang;
}

/**
 * The skip link is the first Tab stop on every page, and it is written in the document's own HTML
 * (client/index.html) so it works before any script runs. That also meant it stayed English on the
 * /es and /pt-br landings, where everything else the person hears is Spanish or Portuguese - the
 * same shape of bug as the document lang, so it is fixed in the same place and from the same
 * catalogue. English stays in the HTML as the pre-hydration label; this only upgrades it.
 */
export function skipLinkLabel(code: string): string {
  return skipLinkTranslation(code).text;
}

/**
 * The label and whether it fell back to English. The served HTML already carries the route's own
 * label (scripts/prerenderSeo.ts rewrites it per route); this covers a client-side move between a
 * locale landing and an English page, where the anchor is not re-fetched.
 */
export function skipLinkTranslation(code: string): { text: string; fellBack: boolean } {
  return translate(code as LanguageCode, "shell.a11y.skipLink");
}

/** The active catalogue language, and a `t()` bound to it. */
export function useT() {
  const code = useLanguage();
  useEffect(() => {
    // I18N-lang-hydration (28 Dec 2026): this writer used documentLangFor, whose first branch answers
    // the store's language whenever the public registry does not resolve the path - so /es and /pt-br
    // declared themselves English after hydration while the served document said es and pt-BR. seo.ts
    // was moved onto desiredDocumentLang on 27 Dec for this same bug (its comment records
    // /how-to-ask-for-a-referral writing "en"); this writer was left behind. Same resolver now, so the
    // two agree: the person's choice, then the route's declaration, then the language the server
    // declared for this document, then the store.
    const lang = desiredDocumentLang(window.location.pathname);
    document.documentElement.lang = lang;
    document.documentElement.dir = dirOf(lang as LanguageCode);
    const skip = document.getElementById("sw-skip-link");
    if (skip) {
      const label = skipLinkTranslation(lang);
      skip.textContent = label.text;
      // Own-language rule: English words inside a Spanish or Portuguese document declare themselves.
      if (label.fellBack && lang !== "en") skip.setAttribute("lang", "en");
      else skip.removeAttribute("lang");
    }
    void loadLanguageFont(code);
  }, [code]);
  return useCallback((keyPath: string, params?: TranslateParams, count?: number) => translate(code, keyPath, params, count).text, [code]);
}
