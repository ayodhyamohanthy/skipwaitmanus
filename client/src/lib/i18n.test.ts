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

  it("lets a chosen language win over the route's own", () => {
    window.history.pushState({}, "", "/pt-br");
    document.documentElement.lang = "pt-BR";
    // es is a reviewed, storable choice; hi is not visible yet, so it would be ignored by the store and prove nothing.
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
