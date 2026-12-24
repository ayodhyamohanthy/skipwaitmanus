// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import postcss from "postcss";

const assets = vi.hoisted(() => ({
  regular: vi.fn(),
  medium: vi.fn(),
  semibold: vi.fn(),
  captureClientError: vi.fn(),
}));

function mockFontImports() {
  // Module-factory results have their own cache, separate from resetModules().
  vi.doMock("@fontsource/noto-sans-devanagari/400.css", async () => {
    await assets.regular();
    return {};
  });
  vi.doMock("@fontsource/noto-sans-devanagari/500.css", async () => {
    await assets.medium();
    return {};
  });
  vi.doMock("@fontsource/noto-sans-devanagari/600.css", async () => {
    await assets.semibold();
    return {};
  });
}
vi.mock("./sentry", () => ({ captureClientError: assets.captureClientError }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mockFontImports();
  assets.regular.mockResolvedValue(undefined);
  assets.medium.mockResolvedValue(undefined);
  assets.semibold.mockResolvedValue(undefined);
  localStorage.clear();
  document.documentElement.lang = "en";
});

afterEach(() => {
  localStorage.clear();
  document.documentElement.lang = "en";
  vi.doUnmock("../../../shared/languages");
});

describe("Hindi font loading", () => {
  it("imports only the three lazy Devanagari font weights", () => {
    const source = readFileSync("client/src/lib/languageFont.ts", "utf8");
    const imports = [...source.matchAll(/import\("([^"]+)"\)/g)].map(match => match[1]);
    expect(imports).toEqual([
      "@fontsource/noto-sans-devanagari/400.css",
      "@fontsource/noto-sans-devanagari/500.css",
      "@fontsource/noto-sans-devanagari/600.css",
    ]);
  });

  it("does not import any font for English or other scripts", async () => {
    const { loadLanguageFont } = await import("./languageFont");
    await loadLanguageFont("en");
    await loadLanguageFont("te");
    for (const loader of [assets.regular, assets.medium, assets.semibold]) {
      expect(loader).not.toHaveBeenCalled();
    }
  });

  it("coalesces concurrent Hindi imports and loads all three weights only once", async () => {
    let release = () => {};
    assets.regular.mockReturnValue(new Promise<void>(resolve => { release = resolve; }));
    const { loadLanguageFont } = await import("./languageFont");
    const first = loadLanguageFont("hi");
    const second = loadLanguageFont("hi");
    expect(first).toBe(second);
    release();
    await Promise.all([first, second]);
    await loadLanguageFont("en");
    await loadLanguageFont("hi");
    for (const loader of [assets.regular, assets.medium, assets.semibold]) {
      expect(loader).toHaveBeenCalledTimes(1);
    }
  });

  it("handles failed imports without exposing the cause and permits a later retry", async () => {
    assets.regular.mockRejectedValueOnce(new Error("/r/private-token?email=private@example.com"));
    const { loadLanguageFont } = await import("./languageFont");
    await expect(loadLanguageFont("hi")).resolves.toBeUndefined();
    expect(assets.captureClientError).toHaveBeenCalledWith(
      new Error("language_font_load_failed"),
      { source: "language-font", language: "hi" },
    );
    expect(JSON.stringify(assets.captureClientError.mock.calls)).not.toContain("private");
    assets.regular.mockResolvedValue(undefined);
    // Vitest caches a rejected module factory, like a browser's module map.
    // Reset that map while preserving the loader's failed-attempt memo.
    vi.resetModules();
    mockFontImports();
    await expect(loadLanguageFont("hi")).resolves.toBeUndefined();
    await loadLanguageFont("hi");
    expect(assets.regular).toHaveBeenCalledTimes(2);
    expect(assets.captureClientError).toHaveBeenCalledTimes(1);
  });

  it("keeps English text and assets when unreviewed Hindi is requested or stored", async () => {
    localStorage.setItem("sw:language", "hi");
    const store = await import("./i18n");
    expect(store.getLanguage()).toBe("en");
    store.setLanguage("hi");
    expect(store.getLanguage()).toBe("en");
    expect(localStorage.getItem("sw:language")).toBe("hi");
    const { result, unmount } = renderHook(() => store.useT());
    expect(result.current("shell.brand")).toBe("SkipWait");
    expect(document.documentElement.lang).toBe("en");
    await vi.waitFor(() => expect(assets.regular).not.toHaveBeenCalled());
    unmount();
  });

  it("loads from the existing language effect only when a reviewed Hindi locale is active", async () => {
    const languages = await import("../../../shared/languages");
    vi.doMock("../../../shared/languages", () => ({
      ...languages,
      isVisibleLanguage: (code: string) => code === "hi" || languages.isVisibleLanguage(code),
    }));
    const store = await import("./i18n");
    store.setLanguage("hi", { persistLocal: false });
    const { result, unmount } = renderHook(() => store.useT());
    expect(document.documentElement.lang).toBe("hi");
    expect(typeof result.current("shell.brand")).toBe("string");
    await vi.waitFor(() => expect(assets.regular).toHaveBeenCalledTimes(1));
    unmount();
    store.setLanguage("en", { persistLocal: false });
    const english = renderHook(() => store.useT());
    expect(document.documentElement.lang).toBe("en");
    expect(english.result.current("shell.brand")).toBe("SkipWait");
    english.unmount();
  });
});

describe("Hindi typography scope", () => {
  it("changes only existing sans tokens under Hindi and restores English without touching mono", () => {
    const root = postcss.parse(readFileSync("client/src/index.css", "utf8"));
    const hindiRules: string[] = [];
    const properties: string[] = [];
    root.walkRules(rule => {
      if (!rule.toString().includes("Noto Sans Devanagari")) return;
      expect(rule.selector).toBe('html[lang="hi"]');
      hindiRules.push(rule.toString());
      rule.walkDecls(declaration => { properties.push(declaration.prop); });
    });
    expect(hindiRules).toHaveLength(1);
    expect(properties.sort()).toEqual(["--font-sans", "--font-ui", "--g-font-sans"]);
    const base = document.createElement("style");
    base.textContent = 'html { --g-font-sans: "Instrument Sans"; --font-ui: "Instrument Sans"; --font-sans: "Instrument Sans"; --g-font-mono: "JetBrains Mono"; --font-mono: "IBM Plex Mono"; }';
    const hindi = document.createElement("style");
    hindi.textContent = hindiRules.join("\n");
    document.head.append(base, hindi);
    try {
      for (const language of ["en", "hi", "en"]) {
        document.documentElement.lang = language;
        const computed = getComputedStyle(document.documentElement);
        for (const property of properties) {
          expect(computed.getPropertyValue(property).includes("Noto Sans Devanagari")).toBe(language === "hi");
        }
        expect(computed.getPropertyValue("--g-font-mono")).toBe('"JetBrains Mono"');
        expect(computed.getPropertyValue("--font-mono")).toBe('"IBM Plex Mono"');
      }
    } finally {
      base.remove();
      hindi.remove();
    }
  });
});
