// @vitest-environment node
// Refs #2344: the boot reveal's brand font starts with the bundle, not after React's first commit.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { loadRevealFonts, REVEAL_FONT_FAMILY, REVEAL_FONT_SAMPLE, REVEAL_FONT_WEIGHTS } from "./revealFonts";

function loader(answer: (font: string) => Promise<unknown>) {
  const calls: Array<[string, string | undefined]> = [];
  return { calls, load: (font: string, text?: string) => { calls.push([font, text]); return answer(font); } };
}

describe("loadRevealFonts", () => {
  it("asks for every brand weight at once, with the ASCII sample, before anything settles", () => {
    const fonts = loader(() => new Promise(() => {}));
    expect(loadRevealFonts(fonts)).toBeInstanceOf(Promise);
    expect(fonts.calls).toEqual(REVEAL_FONT_WEIGHTS.map(weight => [`${weight} 1em "Instrument Sans"`, "Abc 123 skipwait.me"]));
    expect([REVEAL_FONT_FAMILY, REVEAL_FONT_SAMPLE, [...REVEAL_FONT_WEIGHTS]]).toEqual(["Instrument Sans", "Abc 123 skipwait.me", ["400", "500", "600", "700"]]);
  });

  it("settles when every weight has loaded", async () => {
    await expect(loadRevealFonts(loader(font => Promise.resolve([font])))).resolves.toHaveLength(4);
  });

  it("never lets a refused or throwing weight hold the reveal", async () => {
    const fonts = loader(font => {
      if (font.startsWith("500")) return Promise.reject(new Error("network"));
      if (font.startsWith("700")) throw new SyntaxError("bad font");
      return Promise.resolve(["ok"]);
    });
    await expect(loadRevealFonts(fonts)).resolves.toEqual([["ok"], [], ["ok"], []]);
    expect(fonts.calls).toHaveLength(4);
  });

  it("returns null when the browser cannot load fonts on request, so the caller reveals at once", () => {
    expect(loadRevealFonts(undefined)).toBeNull();
    expect(loadRevealFonts(null)).toBeNull();
    expect(loadRevealFonts({ load: "no" } as unknown as Parameters<typeof loadRevealFonts>[0])).toBeNull();
  });

  it("skips the app weights when the landing already revealed early with its own SW Instrument Sans fonts", () => {
    const g = globalThis as { window?: unknown };
    const previous = g.window;
    g.window = { __swLandingEarly: true };
    try {
      const fonts = loader(() => Promise.resolve([]));
      expect(loadRevealFonts(fonts)).toBeNull();
      expect(fonts.calls).toHaveLength(0);
    } finally {
      if (previous === undefined) delete g.window; else g.window = previous;
    }
  });
});

describe("the boot reveal in main.tsx", () => {
  const boot = readFileSync(path.resolve(import.meta.dirname, "../main.tsx"), "utf8");

  it("starts the fonts when the bundle runs on a page that reveals, and waits on that same load", () => {
    const start = boot.indexOf("const revealDefinedOnPage =");
    expect(start).toBeGreaterThan(boot.indexOf("__swBootAlive = true"));
    expect(start).toBeLessThan(boot.indexOf("void bootstrapSmoke(nativeFetch)"));
    const eager = boot.slice(start, boot.indexOf("function revealWhenFontsReady"));
    expect(eager).toContain("revealDefinedOnPage ? loadRevealFonts(document.fonts) : undefined");
    const reveal = boot.slice(boot.indexOf("function revealWhenFontsReady"), boot.indexOf("function revealAfterFirstCommit"));
    expect(reveal).toContain("if (revealFontsReady === undefined) revealFontsReady = loadRevealFonts(document.fonts);");
    expect(reveal).toContain("Promise.race([ready, new Promise(resolve => setTimeout(resolve, 1800))])");
    expect(reveal).not.toMatch(/fonts\.load\(/);
  });
});
