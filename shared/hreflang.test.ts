import { describe, expect, it } from "vitest";
import { languageLinksFor } from "./hreflang";
import { PUBLIC_ROUTES } from "./publicRoutes";

/**
 * I18N-language-control (D-1300, #5837): the visible language control offers, for the route the
 * reader is on, the route's own translated twins and the landing of every live language the route
 * has no twin for. One table (the hreflang cluster) is the source; the function never invents a path.
 */
describe("languageLinksFor", () => {
  const shape = (path: string) => languageLinksFor(path).map(link => [link.hreflang, link.endonym, link.path]);

  it("offers the twins of the Spanish landing: English and Portuguese (Brasil)", () => {
    expect(shape("/es")).toEqual([
      ["en", "English", "/"],
      ["pt-BR", "Português (Brasil)", "/pt-br"],
    ]);
  });

  it("offers the twins of the English landing: Spanish and Portuguese (Brasil)", () => {
    expect(shape("/")).toEqual([
      ["es", "español", "/es"],
      ["pt-BR", "Português (Brasil)", "/pt-br"],
    ]);
  });

  it("offers the twins of the Portuguese landing: English and Spanish", () => {
    expect(shape("/pt-br")).toEqual([
      ["en", "English", "/"],
      ["es", "español", "/es"],
    ]);
  });

  it("offers every translated twin of a clustered guide, each on the same guide", () => {
    expect(shape("/how-to-ask-for-a-referral")).toEqual([
      ["hi", "हिन्दी", "/hi/job-referral-kaise-maange"],
      ["es", "español", "/es/como-pedir-un-referido"],
      ["pt-BR", "Português (Brasil)", "/pt-br/como-pedir-uma-indicacao"],
    ]);
    expect(shape("/hi/job-referral-kaise-maange")).toEqual([
      ["en", "English", "/how-to-ask-for-a-referral"],
      ["es", "español", "/es/como-pedir-un-referido"],
      ["pt-BR", "Português (Brasil)", "/pt-br/como-pedir-uma-indicacao"],
    ]);
  });

  it("offers the Hindi twin on a route that has one, and never a Hindi landing where none exists", () => {
    expect(shape("/choosing-a-job-referral-platform")).toEqual([
      ["hi", "हिन्दी", "/hi/job-referral-platform"],
      ["es", "español", "/es/elegir-plataforma-de-referidos"],
      ["pt-BR", "Português (Brasil)", "/pt-br/como-escolher-plataforma-de-indicacoes"],
    ]);
    expect(languageLinksFor("/es").some(link => link.hreflang === "hi")).toBe(false);
  });

  it("falls back to each live language's landing for a route with no twin", () => {
    expect(shape("/pricing")).toEqual([
      ["en", "English", "/"],
      ["es", "español", "/es"],
      ["pt-BR", "Português (Brasil)", "/pt-br"],
    ]);
  });

  it("never links to the current path and never invents a path", () => {
    const registered = new Set(PUBLIC_ROUTES.map(route => route.route));
    for (const route of PUBLIC_ROUTES) {
      for (const link of languageLinksFor(route.route)) {
        expect(link.path, `${route.route} -> ${link.path}`).not.toBe(route.route);
        expect(registered.has(link.path), `${route.route} -> ${link.path} is a registered route`).toBe(true);
        expect(link.endonym.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
