// @vitest-environment jsdom
// I18N-lang-hydration (28 Dec 2026): the signed-in head writer used to act on every caller. /explore
// calls it from a public route, so after hydration the served robots meta and every hreflang alternate
// were deleted and the document declared itself English. These are the two halves of the guard: a
// public caller's document metadata survives, and a signed-in noindex route behaves exactly as before.
import { beforeEach, describe, expect, it } from "vitest";
import { desiredDocumentLang } from "./documentLanguage";
import { applySignedInSeo } from "./pageTitle";

function servedDocument() {
  document.head.innerHTML = [
    '<meta name="robots" content="index,follow">',
    '<link rel="alternate" hreflang="es" href="https://skipwait.me/es">',
    '<link rel="alternate" hreflang="pt-BR" href="https://skipwait.me/pt-br">',
  ].join("");
  document.documentElement.lang = "es";
}

describe("applySignedInSeo and the document it did not write", () => {
  beforeEach(() => { servedDocument(); });

  it("leaves a public route's language, alternates and robots meta alone", () => {
    applySignedInSeo({ title: "Find a referral", description: "Search companies.", path: "/explore" });
    expect(document.documentElement.lang).toBe("es");
    expect(document.querySelectorAll('link[rel="alternate"][hreflang]')).toHaveLength(2);
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("index,follow");
  });

  it("keeps the signed-in noindex behaviour it was written for", () => {
    applySignedInSeo({ title: "Your queue", description: "Requests.", path: "/queue", robots: "noindex, follow" });
    expect(document.documentElement.lang).toBe("en");
    expect(document.querySelectorAll('link[rel="alternate"][hreflang]')).toHaveLength(0);
    expect(document.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe("noindex, follow");
  });
});

// The other half: the language the writers resolve must be the one the server declared, on the
// localised routes whose paths the store's own lookup used to lose.
describe("the document language a localised route hydrates to", () => {
  it("keeps the served language on /es and /pt-br", () => {
    expect(desiredDocumentLang("/es")).toBe("es");
    expect(desiredDocumentLang("/pt-br")).toBe("pt-BR");
  });
});
