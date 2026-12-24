// D-093 "measure first": the client language store and the translating hook.
// PERF-phone-budget-2500-next: the language state lives in ./i18nStore without the copy catalogue, so the
// entry bundle does not carry the English deck and the locale files; this module keeps the public surface
// and adds useT, which imports the catalogue for the screens that translate.
import { useCallback, useEffect } from "react";
import { LANGUAGES, type LanguageCode } from "../../../shared/languages";
import { translate, type TranslateParams } from "../../../shared/i18n/catalog";
import { loadLanguageFont } from "./languageFont";
import { useLanguage } from "./i18nStore";

export {
  LANGUAGE_STORAGE_KEY,
  UNTRANSLATED_UI_LANGUAGES,
  getLanguage,
  selectableLanguages,
  setLanguage,
  useLanguage,
} from "./i18nStore";

const dirOf = (code: LanguageCode) => LANGUAGES.find(entry => entry.code === code)?.dir ?? "ltr";

/** The active catalogue language, and a `t()` bound to it. */
export function useT() {
  const code = useLanguage();
  useEffect(() => {
    document.documentElement.lang = code;
    document.documentElement.dir = dirOf(code);
    void loadLanguageFont(code);
  }, [code]);
  return useCallback((keyPath: string, params?: TranslateParams, count?: number) => translate(code, keyPath, params, count).text, [code]);
}
