// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderHook } from "@testing-library/react";
import { getLanguage, selectableLanguages, setLanguage, skipLinkLabel, UNTRANSLATED_UI_LANGUAGES, useT } from "./i18n";

// D-093 packet §5.3 red-first tests. They fail on main because ./i18n does not
// exist yet.
const STORE_KEY = "sw:language";

beforeEach(() => {
  globalThis.localStorage?.clear();
  setLanguage("en", { persistLocal: false });
});

afterEach(() => {
  globalThis.localStorage?.clear();
  setLanguage("en", { persistLocal: false });
});

describe("D-093 i18n store", () => {
  it("ignores an invisible code stored in localStorage", async () => {
    globalThis.localStorage.setItem(STORE_KEY, "te");
    vi.resetModules();
    const fresh = await import("./i18n");
    expect(fresh.getLanguage()).toBe("en");
  });

  it("ignores junk stored in localStorage", async () => {
    globalThis.localStorage.setItem(STORE_KEY, "not-a-language");
    vi.resetModules();
    const fresh = await import("./i18n");
    expect(fresh.getLanguage()).toBe("en");
  });

  it("accepts a stored visible language", async () => {
    globalThis.localStorage.setItem(STORE_KEY, "en");
    vi.resetModules();
    const fresh = await import("./i18n");
    expect(fresh.getLanguage()).toBe("en");
  });

  it("never stores a language that is not visible", () => {
    setLanguage("te", { persistLocal: true });
    expect(getLanguage()).toBe("en");
    expect(globalThis.localStorage.getItem(STORE_KEY)).toBeNull();
  });

  it("offers only languages wired to translated app screens (English today; reviewed es/pt hidden)", () => {
    expect(UNTRANSLATED_UI_LANGUAGES).toEqual(["es", "pt"]);
    expect(selectableLanguages().map(entry => entry.code)).toEqual(["en"]);
  });

  it("sets the document lang and dir from the visible language (en/ltr default)", () => {
    const { unmount } = renderHook(() => useT());
    expect(document.documentElement.lang).toBe("en");
    expect(document.documentElement.dir).toBe("ltr");
    unmount();
  });

  // I18N-lang-hydration (owner, 26 Dec 2026): the server publishes lang="es" and lang="pt-BR" on the locale
  // landings and hydration reset both to "en", because the store's default is English and the effect wrote it
  // unconditionally. A screen reader on the Spanish page announced it as English.
  it("leaves the route's own language on the document when nobody has chosen one", () => {
    window.history.pushState({}, "", "/es");
    document.documentElement.lang = "es";
    const { unmount } = renderHook(() => useT());
    expect(document.documentElement.lang).toBe("es");
    unmount();
    window.history.pushState({}, "", "/");
  });

  // I18N-lang-copy (owner, 1 Jan 2027): the /pt-br page renders landingContentFor("pt-BR"), not the store's
  // catalogue, so a stored "es" describes the setting and not the words. Measured on the served build with
  // sw:language="en": Portuguese title, h1 and skip link, lang="en". The route wins here.
  it("keeps the route's own language when the stored language is another", () => {
    window.history.pushState({}, "", "/pt-br");
    document.documentElement.lang = "pt-BR";
    setLanguage("es");
    const { unmount } = renderHook(() => useT());
    expect(document.documentElement.lang).toBe("pt-BR");
    unmount();
    window.history.pushState({}, "", "/");
    globalThis.localStorage?.clear();
    setLanguage("en", { persistLocal: false });
  });

  // The other half of the 26 Dec rule still stands: where the app's copy is the store's to translate, the choice
  // is the answer, and useT is the writer that carries it.
  it("lets a chosen language decide a route with no copy of its own", () => {
    window.history.pushState({}, "", "/jobs");
    document.documentElement.lang = "en";
    setLanguage("es");
    const { unmount } = renderHook(() => useT());
    expect(document.documentElement.lang).toBe("es");
    unmount();
    window.history.pushState({}, "", "/");
    globalThis.localStorage?.clear();
    setLanguage("en", { persistLocal: false });
  });

  it("useT looks up the active language and returns plain text", () => {
    const { result } = renderHook(() => useT());
    expect(result.current("shell.brand")).toBe("SkipWait");
  });
});

describe("the skip link speaks the page's language", () => {
  // The skip link is the first Tab stop and lives in the document's own HTML, so it shipped English
  // on the /es and /pt-br landings while everything around it was translated.
  it("is Spanish on the Spanish landing, Portuguese on the Portuguese one, and English otherwise", () => {
    expect(skipLinkLabel("es")).toBe("Saltar al contenido principal");
    expect(skipLinkLabel("pt")).toBe("Pular para o conteúdo principal");
    expect(skipLinkLabel("en")).toBe("Skip to main content");
  });

  it("falls back to the English label rather than to silence when a language has no catalogue entry", () => {
    // A language with no registered tree must read English, never an empty first Tab stop.
    expect(skipLinkLabel("de")).toBe("Skip to main content");
  });
});
