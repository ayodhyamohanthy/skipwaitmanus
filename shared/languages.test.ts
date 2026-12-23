import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LANGUAGES, LANGUAGE_CAPTURE_ENABLED, isVisibleLanguage, signupLanguageOf, visibleLanguages } from "./languages";

// D-093 packet §5.1 test 1. Red first: shared/languages.ts does not exist yet.
describe("D-093 language registry", () => {
  it("holds the six endonym entries named by D-093 plus the hidden es/pt entries (I18N-es-pt-landing)", () => {
    expect(LANGUAGES.map(entry => [entry.code, entry.endonym, entry.script, entry.dir])).toEqual([
      ["en", "English", "Latn", "ltr"],
      ["hi", "हिन्दी", "Deva", "ltr"],
      ["te", "తెలుగు", "Telu", "ltr"],
      ["or", "ଓଡ଼ିଆ", "Orya", "ltr"],
      ["ta", "தமிழ்", "Taml", "ltr"],
      ["kn", "ಕನ್ನಡ", "Knda", "ltr"],
      ["es", "español", "Latn", "ltr"],
      ["pt", "Português (Brasil)", "Latn", "ltr"],
    ]);
  });

  it("shows only reviewed English while capture is enabled", () => {
    expect(visibleLanguages().map(entry => entry.code)).toEqual(["en", "es", "pt"]);
    expect(isVisibleLanguage("en")).toBe(true);
    expect(isVisibleLanguage("te")).toBe(false);
    // I18N-es-pt-landing: es/pt reviewed by native-level reviewers (Dec 7 2026), now visible.
    expect(isVisibleLanguage("es")).toBe(true);
    expect(isVisibleLanguage("pt")).toBe(true);
    expect(isVisibleLanguage(null)).toBe(false);
    expect(LANGUAGE_CAPTURE_ENABLED).toBe(true);
  });

  it("reduces a browser tag to its primary subtag only", () => {
    expect(signupLanguageOf("te-IN")).toBe("te");
    expect(signupLanguageOf("pt-BR")).toBe("pt");
    expect(signupLanguageOf("es-ES")).toBe("es");
    expect(signupLanguageOf("es-419")).toBe("es");
    expect(signupLanguageOf("")).toBeNull();
    expect(signupLanguageOf(42)).toBeNull();
    expect(signupLanguageOf("not a tag")).toBeNull();
    expect(signupLanguageOf("en-GB")).toBe("en");
    expect(signupLanguageOf("ta-SG")).toBe("ta");
  });

  it("derives nothing from a place or a full language list", () => {
    const source = readFileSync(new URL("./languages.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/CF-IPCountry|navigator\.languages|\.region\b|\bcountry\b/i);
    for (const entry of LANGUAGES) {
      expect(Object.keys(entry).some(key => /place|country|region/i.test(key))).toBe(false);
    }
    // Two tags that differ only past the hyphen must land on the same code.
    expect(signupLanguageOf("en-IN")).toBe(signupLanguageOf("en-AU"));
  });
});
