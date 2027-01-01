// I18N-lang-writer (owner, 27 Dec 2026): the server declares the document's language on a prerendered route -
// `/es` sends lang="es", `/pt-br` lang="pt-BR", the Hindi guides lang="hi" - and the client reset it to "en" during
// hydration, so a screen reader announced a Spanish page as English. The writer was found on the live build rather
// than guessed at: `initializeDevicePreferences` in ./device, called from main.tsx before React mounts, wrote
// root.lang = "en" unconditionally, and applySeo wrote the store default when its own lookup resolved nothing.
// Both are fixed at the writer. This module keeps the one answer both of them now read: the route's declaration,
// the language the server declared for this document, and a language the person actually chose on this device.
import { useEffect } from "react";
import { publicRouteLang } from "@shared/publicRouteLang";
import { LANGUAGES } from "@shared/languages";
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
 * The language the document should declare. The order is the language of the words on the page, not the order of
 * the mechanisms that happen to know it:
 *
 *  1. the route's own language, when the route publishes its own copy (/es renders Spanish words whatever the
 *     store holds, so the document must say es - a screen reader reads the copy, not the setting);
 *  2. a language the person actually chose on this device, for the routes that have no copy of their own;
 *  3. the language the server declared for this document (prerendered routes the table above does not list);
 *  4. the store's language.
 *
 * I18N-lang-copy (owner, 1 Jan 2027): step 1 comes before step 2 on purpose, and it inverts the 26 Dec order. That
 * order let the store win on every route, which was written when a chosen language was expected to move the whole
 * app; it does not move the locale landings, whose copy comes from landingContentFor(route) rather than from the
 * store. Measured on the served build: with sw:language="en" stored, /es and /pt-br kept their Spanish and
 * Portuguese title, h1 and skip link but declared lang="en", and an English account's language sync writes exactly
 * that key. The person's choice still wins wherever the app's copy is the thing being translated, which is every
 * route without a language of its own - that is the part of the 26 Dec rule that stands.
 *
 * The location is read as well because a caller's own path can be a label rather than a route - the locale landings
 * once called applySeo with "/landing-home" while the browser was on /es, and a path that resolves to nothing is
 * not evidence of English.
 */
export function desiredDocumentLang(path: string = typeof location === "undefined" ? "" : location.pathname): string {
  const here = typeof location === "undefined" ? path : location.pathname;
  const routeLang = publicRouteLang(path) ?? publicRouteLang(here);
  if (routeLang) return routeLang;
  // The store's language is the app's own copy, so it beats a server declaration for this document: a person who
  // chose Hindi must not be handed the English the server happened to send. The server's declaration is the answer
  // only while nobody has moved the store off its default.
  const store = getLanguage();
  if (hasChosenLanguage() || store !== "en") return store;
  return serverLangFor(path) ?? store;
}

/**
 * I18N-lang-choice (owner, 27 Dec 2026): a person's language choice has to reach the document on any route, not
 * only on the ones that mount useT. The observer that used to cover this was removed with the write it was
 * masking, so the applier is explicit now: called once from the app root, it writes the resolved answer when the
 * store changes, and only when that answer differs from what the document already says - so a page the server
 * declared keeps its language until someone actually chooses, and then the choice wins.
 */
export function useDocumentLanguage(path?: string): void {
  const code = useLanguage();
  const routePath = path ?? (typeof location === "undefined" ? "" : location.pathname);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const want = desiredDocumentLang(routePath);
    if (document.documentElement.lang !== want) document.documentElement.lang = want;
    const wantDir = LANGUAGES.find(entry => entry.code === want)?.dir ?? "ltr";
    if (document.documentElement.dir !== wantDir) document.documentElement.dir = wantDir;
  }, [code, routePath]);
}
