// @vitest-environment jsdom
// I18N-lang-writer: the server declares the document's language on a prerendered route and both writers read it
// back through these two answers. The observer that used to correct a foreign write is gone: the write was named
// (initializeDevicePreferences in ./device) and fixed at its source, so there is nothing left to correct.
import React from "react";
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

// I18N-lang-choice (owner, 27 Dec 2026): with the observer gone, a person's language choice has to move the
// document's language on any route - not only where useT happens to be mounted. These fail on the build that
// removed the observer, which is the point: the capability was carried by the mechanism that was removed.
describe("a person's language choice reaches the document", () => {
  // "pt" rather than "hi": hi is in the registry but unreviewed, so it is never selectable and setLanguage
  // refuses it - a choice a person cannot make is not the case this covers.
  it("writes the chosen language on a route the server declared in another one", async () => {
    const mod = await loadWith("/es", "es");
    const { setLanguage } = await import("./i18nStore");
    const { render, cleanup, act } = await import("@testing-library/react");
    function Probe() { mod.useDocumentLanguage(); return null; }
    render(React.createElement(Probe));
    expect(document.documentElement.getAttribute("lang")).toBe("es");
    act(() => { setLanguage("pt"); });
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.documentElement.getAttribute("lang")).toBe("pt");
    cleanup();
  });

  it("writes nothing at mount when the server's language is already the answer", async () => {
    const mod = await loadWith("/es", "es");
    const { render, cleanup } = await import("@testing-library/react");
    function Probe() { mod.useDocumentLanguage(); return null; }
    const el = document.documentElement;
    let writes = 0;
    const orig = el.setAttribute.bind(el);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (el as any).setAttribute = (name: string, value: string) => {
      if (String(name).toLowerCase() === "lang") writes += 1;
      return orig(name, value);
    };
    render(React.createElement(Probe));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(writes).toBe(0);
    expect(el.getAttribute("lang")).toBe("es");
    cleanup();
  });
});
