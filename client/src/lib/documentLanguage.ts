// I18N-lang-writer (owner, 27 Dec 2026): the server declares the document's language on a prerendered route -
// `/es` sends lang="es", `/pt-br` lang="pt-BR", the Hindi guides lang="hi" - and the client reset it to "en" during
// hydration, so a screen reader announced a Spanish page as English. The writer was found on the live build rather
// than guessed at: `initializeDevicePreferences` in ./device, called from main.tsx before React mounts, wrote
// root.lang = "en" unconditionally, and applySeo wrote the store default when its own lookup resolved nothing.
// Both are fixed at the writer. This module keeps the one answer both of them now read: the route's declaration,
// the language the server declared for this document, and a language the person actually chose on this device.
import { useEffect } from "react";
import { publicRouteLang } from "@shared/publicRouteLang";
import { getLanguage, hasChosenLanguage, useLanguage } from "./i18nStore";

/** The path the server rendered this document for, and the language it declared for it. */
const bootPath = typeof location === "undefined" ? "" : location.pathname;
const serverDeclaredLang = typeof document === "undefined" ? null : document.documentElement.getAttribute("lang");

/** The server's own answer, but only while the page is still the one the server rendered. */
export function serverLangFor(path: string): string | null {
  if (!serverDeclaredLang || path !== bootPath) return null;
  return serverDeclaredLang;
}

/**
 * The language the document should declare: a person's choice, else the route's, else the route the browser is
 * actually on, else the language the server declared for this document, else the store's. The location is read
 * because a caller's own path can be a label rather than a route - the locale landings call applySeo with
 * "/landing-home" while the browser is on /es, and a path that resolves to nothing is not evidence of English.
 */
export function desiredDocumentLang(path: string = typeof location === "undefined" ? "" : location.pathname): string {
  if (hasChosenLanguage()) return getLanguage();
  const here = typeof location === "undefined" ? path : location.pathname;
  return publicRouteLang(path) ?? publicRouteLang(here) ?? serverLangFor(path) ?? getLanguage();
}

/**
 * I18N-lang-choice (owner, 27 Dec 2026): a person's language choice has to reach the document on any route, not
 * only on the ones that mount useT. The observer that used to cover this was removed with the write it was
 * masking, so the applier is explicit now: called once from the app root, it writes the resolved answer when the
 * store changes, and only when that answer differs from what the document already says - so a page the server
 * declared keeps its language until someone actually chooses, and then the choice wins.
 */
export function useDocumentLanguage(): void {
  const code = useLanguage();
  useEffect(() => {
    if (typeof document === "undefined") return;
    const want = desiredDocumentLang();
    if (document.documentElement.lang !== want) document.documentElement.lang = want;
  }, [code]);
}
