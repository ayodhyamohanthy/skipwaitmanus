// D-093 "measure first": the client language store. Signed out, the choice is
// the device-local value (localStorage "sw:language") and only English is
// visible today; signing in, the account's saved language wins and the local
// copy is updated (packet §4.8). Only a language marked reviewed in
// shared/languages.ts is ever stored, rendered or synced — an unreviewed code
// in storage is ignored. Formatting (dates, numbers, currency) stays on the
// device locale (device.ts unchanged, packet §4.9).
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { LANGUAGES, visibleLanguages, type LanguageCode, type LanguageEntry } from "../../../shared/languages";
import { translate, type TranslateParams } from "../../../shared/i18n/catalog";
import { loadLanguageFont } from "./languageFont";

export const LANGUAGE_STORAGE_KEY = "sw:language";

/**
 * FIRSTVISIT-language-switch (packet §2.24, D-153): a reviewed catalogue is not enough — a language is
 * selectable only once the screens a person uses are actually translated and wired to useT. The es and pt
 * catalogues are reviewed but the app screens still render English, so offering them would be a setting
 * that does nothing; hiding them here keeps the picker and consent line closed until they are wired.
 * The shared D-093 language row stays the owner's; emptying this list offers those languages again.
 */
export const UNTRANSLATED_UI_LANGUAGES: readonly LanguageCode[] = Object.freeze(["es", "pt"]);

export function selectableLanguages(source: readonly LanguageEntry[] = visibleLanguages()): readonly LanguageEntry[] {
  return source.filter(entry => !UNTRANSLATED_UI_LANGUAGES.includes(entry.code));
}

function isSelectableLanguage(code: unknown): code is LanguageCode {
  return typeof code === "string"
    && visibleLanguages().some(entry => entry.code === code)
    && !UNTRANSLATED_UI_LANGUAGES.includes(code as LanguageCode);
}

function readLocal(): LanguageCode {
  try {
    const raw = globalThis.localStorage?.getItem(LANGUAGE_STORAGE_KEY);
    return isSelectableLanguage(raw) ? raw : "en";
  } catch {
    return "en";
  }
}

let current: LanguageCode = readLocal();
const listeners = new Set<() => void>();

export function getLanguage(): LanguageCode {
  return current;
}

export function setLanguage(code: LanguageCode, { persistLocal = true }: { persistLocal?: boolean } = {}) {
  if (!isSelectableLanguage(code) || code === current) {
    if (isSelectableLanguage(code) && persistLocal) {
      try { globalThis.localStorage?.setItem(LANGUAGE_STORAGE_KEY, code); } catch { /* storage unavailable: keep in memory */ }
    }
    return;
  }
  current = code;
  if (persistLocal) {
    try { globalThis.localStorage?.setItem(LANGUAGE_STORAGE_KEY, code); } catch { /* storage unavailable: keep in memory */ }
  }
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLanguage(): LanguageCode {
  return useSyncExternalStore(subscribe, getLanguage, getLanguage);
}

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
