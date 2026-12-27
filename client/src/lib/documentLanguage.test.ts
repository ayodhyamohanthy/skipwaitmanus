// @vitest-environment jsdom
// I18N-lang-writer: the server declares the document's language on a prerendered route and both writers read it
// back through these two answers. The observer that used to correct a foreign write is gone: the write was named
// (initializeDevicePreferences in ./device) and fixed at its source, so there is nothing left to correct.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function loadWith(path: string, serverLang: string) {
  vi.resetModules();
  document.documentElement.removeAttribute("lang");
  document.documentElement.setAttribute("lang", serverLang);
  window.history.replaceState(null, "", path);
  return import("./documentLanguage");
}

beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("lang");
});

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("lang");
  window.history.replaceState(null, "", "/");
});

describe("the document language after hydration", () => {
  it("keeps the language the server sent on /es", async () => {
    const mod = await loadWith("/es", "es");
    expect(mod.desiredDocumentLang()).toBe("es");
    expect(mod.serverLangFor("/es")).toBe("es");
  });

  it("keeps the language the server sent on /pt-br", async () => {
    const mod = await loadWith("/pt-br", "pt-BR");
    expect(mod.desiredDocumentLang()).toBe("pt-BR");
  });

  it("keeps the Hindi guides on hi, which already worked", async () => {
    const mod = await loadWith("/hi/job-referral-kaise-maange", "hi");
    expect(mod.desiredDocumentLang()).toBe("hi");
  });

  it("does not carry the server's language onto a different path", async () => {
    const mod = await loadWith("/es", "es");
    window.history.replaceState(null, "", "/");
    expect(mod.desiredDocumentLang()).toBe("en");
    expect(mod.serverLangFor("/")).toBeNull();
  });

  it("lets a person's own choice win over the route", async () => {
    const mod = await loadWith("/es", "es");
    localStorage.setItem("sw:language", "en");
    expect(mod.desiredDocumentLang()).toBe("en");
  });
});
