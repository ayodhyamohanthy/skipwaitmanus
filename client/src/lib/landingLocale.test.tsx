// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useLandingDocumentLang } from "./landingLocale";

afterEach(() => {
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
});

describe("useLandingDocumentLang (D-973)", () => {
  it.each([
    ["/", "en"],
    ["/es", "es"],
    ["/pt-br", "pt-BR"],
  ] as const)("keeps %s at lang=%s after hydration", (path, lang) => {
    renderHook(() => useLandingDocumentLang(path));
    expect(document.documentElement.lang).toBe(lang);
    expect(document.documentElement.dir).toBe("ltr");
  });
});
