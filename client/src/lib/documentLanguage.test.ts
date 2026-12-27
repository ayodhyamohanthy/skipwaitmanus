// @vitest-environment jsdom
// I18N-lang-hydration: the server declares the document's language on a prerendered route and hydration must
// not reset it to the store default. Proof of the shape, on the same routes the live site serves.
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

  it("puts the attribute back when something else resets it", async () => {
    const mod = await loadWith("/es", "es");
    const stop = mod.keepDocumentLanguage();
    expect(document.documentElement.getAttribute("lang")).toBe("es");
    document.documentElement.setAttribute("lang", "en");
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(document.documentElement.getAttribute("lang")).toBe("es");
    stop();
  });

  it("corrects a foreign write once and does not fight itself", async () => {
    const mod = await loadWith("/es", "es");
    delete window.__swLangWrites;
    const el = document.documentElement;
    let writes = 0;
    const orig = el.setAttribute.bind(el);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (el as any).setAttribute = (name: string, value: string) => {
      if (String(name).toLowerCase() === "lang") writes += 1;
      return orig(name, value);
    };
    const stop = mod.keepDocumentLanguage();
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(writes).toBe(0);
    el.setAttribute("lang", "en");
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(el.getAttribute("lang")).toBe("es");
    expect(writes).toBe(2);
    await new Promise(resolve => setTimeout(resolve, 25));
    expect(writes).toBe(2);
    // The record is what names an unknown writer on a live page: one entry, what it changed and from where.
    expect(window.__swLangWrites).toHaveLength(1);
    expect(window.__swLangWrites?.[0]).toMatchObject({ from: "en", to: "es" });
    expect(window.__swLangWrites?.[0].stack.length).toBeGreaterThan(0);
    stop();
  });
});
