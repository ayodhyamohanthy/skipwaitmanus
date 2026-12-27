// I18N-lang-hydration (owner, 27 Dec 2026): the server declares the document's language on a prerendered
// route - `/es` sends lang="es", `/pt-br` lang="pt-BR", the Hindi guides lang="hi" - and the client reset it to
// the store's default English during hydration. Measured on 91dc60d58: the served document is lang="es" and the
// hydrated attribute is "en" with no `dir` written, so a screen reader announces a Spanish page as English. The
// Hindi guides had the same shape on the same build.
//
// Two answers own this attribute and nothing else does: the language the route declares, and a language the
// person actually chose on this device. Anything else written to it is put back, which also covers a writer we
// have not found: whichever module sets it, the attribute ends on the route's language rather than the default.
import { publicRoute } from "@shared/publicRoutes";
import { getLanguage, hasChosenLanguage } from "./i18nStore";

/** A write this guard had to correct, with the stack that made it - the only way to name a writer we cannot find. */
export interface LangWriteRecord {
  from: string | null;
  to: string;
  stack: string;
}

declare global {
  interface Window {
    /** The first foreign writes to the document language, for reading back from a live page. */
    __swLangWrites?: LangWriteRecord[];
  }
}

/** Record a corrected write, keeping the stack short enough to read in a page read. */
function recordWrite(from: string | null, to: string): void {
  if (typeof window === "undefined") return;
  const writes = (window.__swLangWrites ??= []);
  if (writes.length >= 3) return;
  const stack = (new Error().stack ?? "")
    .split("\n")
    .slice(1, 7)
    .map(line => line.trim().replace(/^at\s+/, "").replace(/^https?:\/\/[^/]+/, ""))
    .join(" | ");
  writes.push({ from, to, stack });
}

/** The path the server rendered this document for, and the language it declared for it. */
const bootPath = typeof location === "undefined" ? "" : location.pathname;
const serverDeclaredLang = typeof document === "undefined" ? null : document.documentElement.getAttribute("lang");

/** The server's own answer, but only while the page is still the one the server rendered. */
export function serverLangFor(path: string): string | null {
  if (!serverDeclaredLang || path !== bootPath) return null;
  return serverDeclaredLang;
}

/** The language the document should declare: a person's choice, else the route's, else the server's, else the store. */
export function desiredDocumentLang(path: string = typeof location === "undefined" ? "" : location.pathname): string {
  if (hasChosenLanguage()) return getLanguage();
  return publicRoute(path)?.lang ?? serverLangFor(path) ?? getLanguage();
}

/**
 * Hold the document's language to `desiredDocumentLang` while this is mounted. Called once from the app root
 * after hydration: a route the server declared keeps its language, a client-side route change still moves it,
 * and a language the person picks still applies. Returns a cleanup.
 */
export function keepDocumentLanguage(): () => void {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return () => {};
  const element = document.documentElement;
  const apply = () => {
    const want = desiredDocumentLang();
    const current = element.getAttribute("lang");
    if (current !== want) {
      recordWrite(current, want);
      element.setAttribute("lang", want);
    }
  };
  apply();
  const observer = new MutationObserver(apply);
  observer.observe(element, { attributes: true, attributeFilter: ["lang"] });
  return () => observer.disconnect();
}
