// LAYER-critical-css-inline (28 Dec 2026): production ba715dc34 shipped /explore with its whole `@layer utilities`
// cancelled. The inlined copy carried the base reset loose in the document, and an unlayered rule outranks every
// layered rule, so `p-4` computed 0px padding and `mx-4` 0px margin on that page while the same sheet styled every
// other page. These pin the shape that caused it: whatever a caller inlines goes inside `@layer base`, and nothing
// is left outside it to outrank the sheet.
import { describe, expect, it } from "vitest";
import { COMPANY_SEO_CRITICAL_CSS } from "./companySeoCriticalCss";
import { EXPLORE_CRITICAL_CSS } from "./exploreCriticalCss";
import { withInlinedCriticalCss } from "./criticalCssInjection";

const SHELL = `<!doctype html><html><head><link rel="stylesheet" href="/assets/index-abc.css"></head><body><div id="root"></div></body></html>`;

/** The text of the single `@layer base{...}` at-rule, and everything left outside it. */
function splitLayerBlock(css: string): { inside: string; outside: string } {
  const start = css.indexOf("@layer base{");
  if (start < 0) return { inside: "", outside: css };
  let depth = 0;
  for (let index = start + "@layer base".length; index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    else if (css[index] === "}") {
      depth -= 1;
      if (depth === 0) return { inside: css.slice(start, index + 1), outside: css.slice(0, start) + css.slice(index + 1) };
    }
  }
  return { inside: "", outside: css };
}

const inlinedStyle = (css: string): string => {
  const out = withInlinedCriticalCss(SHELL, css, { style: "data-test-critical", sheet: "data-test-sheet", fallback: "data-test-fallback" });
  const match = /<style data-test-critical>([\s\S]*?)<\/style>/.exec(out);
  if (!match) throw new Error("the rewrite did not inline a style block");
  return match[1]!;
};

describe("an inlined critical block stays below the stylesheet's own layers", () => {
  it.each([
    ["the explore listing", EXPLORE_CRITICAL_CSS],
    ["the company page", COMPANY_SEO_CRITICAL_CSS],
  ])("wraps every rule of %s in @layer base and leaves nothing outside it", (_label, css) => {
    const style = inlinedStyle(css);
    const { inside, outside } = splitLayerBlock(style);
    expect(inside.length).toBeGreaterThan(0);
    // Nothing outside the layer may open a block: a stray rule there would outrank `@layer utilities` again.
    expect(outside).not.toContain("{");
    expect(style.startsWith("@layer base{")).toBe(true);
    expect(style.endsWith("}")).toBe(true);
  });

  it("keeps the reset inside the layer, which is the rule that cancelled the utilities", () => {
    const style = inlinedStyle(EXPLORE_CRITICAL_CSS);
    const { inside, outside } = splitLayerBlock(style);
    expect(inside).toContain("box-sizing:border-box");
    expect(outside).not.toContain("box-sizing");
    expect(outside).not.toContain("padding:0");
    expect(outside).not.toContain("margin:0");
  });

  it("still inlines the same rules, so first paint does not lose a byte of styling", () => {
    const style = inlinedStyle(EXPLORE_CRITICAL_CSS);
    expect(style).toContain("@layer base{");
    for (const rule of [":root{--spacing:.25rem}", "html{scroll-behavior:smooth", "button,input,select,optgroup,textarea{font:inherit"]) {
      expect(style).toContain(rule);
    }
  });
});
