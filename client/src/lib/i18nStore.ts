// D-093 "measure first": the client language store. Signed out, the choice
// is the device-local value (localStorage "sw:language") and only English is
// visible today; signing in, the account's saved language wins and the local
// copy is updated (packet §4.8). Only a language marked reviewed in
// shared/languages.ts is ever stored, rendered or synced — an unreviewed code
// in storage is ignored. Formatting (dates, numbers, currency) stays on the
// device locale (device.ts unchanged, packet §4.9).
//
// PERF-phone-budget-2500-next: the language state lives here without the copy catalogue, so the entry
// bundle (useLanguageSync, the language picker and the consent line) does not carry the English deck and
// the locale files. useT and the catalogue stay in ./i18n and load with the screens that translate.
import { useSyncExternalStore } from "react";
import { isVisibleLanguage, visibleLanguages, type LanguageCode, type LanguageEntry } from "../../../shared/languages";

export const LANGUAGE_STORAGE_KEY = "sw:language";

/**
 * FIRSTVISIT-language-switch (packet §2.24, D-153): a reviewed catalogue is not enough for a switch — a
 * language is offered only once the screens a person uses are actually translated and wired to useT. The
 * es and pt catalogues are reviewed but the app screens still render English, so offering them would be a
 * setting that does nothing; the picker and consent line stay closed until they are wired. The shared D-093
 * language row stays the owner's; emptying this list offers those languages again.
 */
export const UNTRANSLATED_UI_LANGUAGES: readonly LanguageCode[] = Object.freeze(["es", "pt"]);

export function selectableLanguages(source: readonly LanguageEntry[] = visibleLanguages()): readonly LanguageEntry[] {
  return source.filter(entry => !UNTRANSLATED_UI_LANGUAGES.includes(entry.code));
}

function readLocal(): LanguageCode {
  try {
    const raw = globalThis.localStorage?.getItem(LANGUAGE_STORAGE_KEY);
    return isVisibleLanguage(raw) ? raw : "en";
  } catch {
    return "en";
  }
}

function isVisible(code: unknown): code is LanguageCode {
  return isVisibleLanguage(code);
}

let current: LanguageCode = readLocal();
const listeners = new Set<() => void>();

export function getLanguage(): LanguageCode {
  return current;
}

/**
 * I18N-lang-hydration (owner, 26 Dec 2026): whether a language was ever chosen on this device, as opposed to the
 * default. The difference matters because the default is not a choice: a page the server published as Spanish keeps
 * its own language, and only a person who picked one may change it.
 */
export function hasChosenLanguage(): boolean {
  try {
    return isVisibleLanguage(globalThis.localStorage?.getItem(LANGUAGE_STORAGE_KEY));
  } catch {
    return false;
  }
}

export function setLanguage(code: LanguageCode, { persistLocal = true }: { persistLocal?: boolean } = {}) {
  if (!isVisible(code) || code === current) {
    if (isVisible(code) && persistLocal) {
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
