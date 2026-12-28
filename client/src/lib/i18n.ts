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
  return translate(code as LanguageCode, "shell.a11y.skipLink").text;
}

/** The active catalogue language, and a `t()` bound to it. */
export function useT() {
  const code = useLanguage();
  useEffect(() => {
    const lang = documentLangFor(window.location.pathname, code);
    document.documentElement.lang = lang;
    document.documentElement.dir = dirOf(lang as LanguageCode);
    const skip = document.getElementById("sw-skip-link");
    if (skip) skip.textContent = skipLinkLabel(lang);
    void loadLanguageFont(code);
  }, [code]);
  return useCallback((keyPath: string, params?: TranslateParams, count?: number) => translate(code, keyPath, params, count).text, [code]);
}
