import { readFileSync } from "node:fs";
import postcss, { type AtRule, type Rule } from "postcss";
import { describe, expect, it } from "vitest";

// PERF-landing-perf: the hero island paints before SW Instrument Sans arrives, so on most loads the first frame is
// in a fallback face and the brand font swaps in afterwards. A fallback whose line breaks differ from the brand
// font's reflows the hero at the swap. These pins hold the measured fallback faces in place: Arial (iPhone, Mac,
// Windows) and Roboto (Android, which has no Arial), with the brand font's vertical metrics and a width adjustment
// measured on the island's own strings. The measurement and its results are in docs/plans/PERF-landing-perf.md.

const css = postcss.parse(readFileSync(new URL("../../../index.css", import.meta.url), "utf8"));

function fontFaces(family: string): Map<string, Record<string, string>> {
  const faces = new Map<string, Record<string, string>>();
  css.walkAtRules("font-face", (rule: AtRule) => {
    const decls: Record<string, string> = {};
    rule.walkDecls(decl => {
      decls[decl.prop] = decl.value;
    });
    if (decls["font-family"] === `"${family}"`) faces.set(decls["font-weight"], decls);
  });
  return faces;
}

function landingStacks(): string[] {
  const stacks: string[] = [];
  css.walkRules((rule: Rule) => {
    if (rule.selector !== ".sw-landing" && rule.selector !== ".sw-landing :is(h1,h2,h3)") return;
    rule.walkDecls("font-family", decl => {
      stacks.push(decl.value);
    });
  });
  return stacks;
}

const VERTICAL = { "ascent-override": "97%", "descent-override": "25%", "line-gap-override": "0%" };

describe("landing fallback faces (PERF-landing-perf)", () => {
  it("names the Arial face, then the Roboto face, before any unadjusted system font in both landing stacks", () => {
    const stacks = landingStacks();
    expect(stacks).toHaveLength(2);
    for (const stack of stacks) {
      expect(stack).toBe('"SW Instrument Sans","SW Instrument Sans Fallback","SW Instrument Sans Roboto Fallback",Arial,sans-serif');
    }
  });

  it("keeps the Arial face at the widths measured to wrap the island like the brand font", () => {
    const faces = fontFaces("SW Instrument Sans Fallback");
    expect(faces.get("400")).toMatchObject({ src: 'local("Arial")', "size-adjust": "102%", ...VERTICAL });
    expect(faces.get("500")).toMatchObject({ src: 'local("Arial")', "size-adjust": "102.9%", ...VERTICAL });
  });

  it("gives Android a Roboto face with the brand font's vertical metrics and its own measured width", () => {
    const faces = fontFaces("SW Instrument Sans Roboto Fallback");
    expect(faces.get("400")).toMatchObject({ src: 'local("Roboto"),local("Roboto-Regular")', "size-adjust": "102%", ...VERTICAL });
    expect(faces.get("500")).toMatchObject({
      src: 'local("Roboto Medium"),local("Roboto-Medium"),local("Roboto")',
      "size-adjust": "102.6%",
      ...VERTICAL,
    });
  });

  it("never declares a fallback face that downloads anything or waits on display rules", () => {
    for (const family of ["SW Instrument Sans Fallback", "SW Instrument Sans Roboto Fallback"]) {
      for (const face of fontFaces(family).values()) {
        expect(face.src).not.toMatch(/url\(/);
        expect(face["font-display"]).toBeUndefined();
      }
    }
  });
});
