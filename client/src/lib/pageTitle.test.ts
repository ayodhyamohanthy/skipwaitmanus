// @vitest-environment jsdom
// I18N-lang-copy (owner, 1 Jan 2027): applySignedInSeo used to write lang="en" unconditionally. It is the writer the
// goal-common chunk carries, so it was a third answer to the document-language question and the only one that could
// not be right on a localised route. These pin it to the shared resolver instead.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applySignedInSeo } from "./pageTitle";

beforeEach(() => {
  localStorage.clear();
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("lang");
  window.history.replaceState(null, "", "/");
});

describe("applySignedInSeo and the document language", () => {
  it("declares the route's own language instead of a hard-coded en", () => {
    window.history.replaceState(null, "", "/es");
    document.documentElement.setAttribute("lang", "es");
    applySignedInSeo({ title: "Referidos", description: "d", path: "/es" });
    expect(document.documentElement.getAttribute("lang")).toBe("es");
  });

  it("still declares English on a signed-in route with no language of its own", () => {
    window.history.replaceState(null, "", "/explore");
    document.documentElement.setAttribute("lang", "es");
    applySignedInSeo({ title: "Find a referral", description: "d", path: "/explore" });
    expect(document.documentElement.getAttribute("lang")).toBe("en");
  });

  it("lets a person's own language decide a route with no copy of its own", async () => {
    const { setLanguage } = await import("./i18nStore");
    window.history.replaceState(null, "", "/explore");
    setLanguage("es");
    applySignedInSeo({ title: "Find a referral", description: "d", path: "/explore" });
    expect(document.documentElement.getAttribute("lang")).toBe("es");
    setLanguage("en", { persistLocal: false });
  });

  it("removes the twin alternates a localised page leaves behind, since these routes have none", () => {
    document.head.querySelectorAll("link[rel=alternate][hreflang]").forEach(node => node.remove());
    const link = document.createElement("link");
    link.rel = "alternate";
    link.hreflang = "es";
    link.href = "https://skipwait.me/es";
    document.head.appendChild(link);
    applySignedInSeo({ title: "Find a referral", description: "d", path: "/explore" });
    expect(document.head.querySelectorAll("link[rel=alternate][hreflang]")).toHaveLength(0);
  });
});
