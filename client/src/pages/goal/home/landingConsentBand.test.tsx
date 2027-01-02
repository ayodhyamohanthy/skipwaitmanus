// LANDING-consent-band and LANDING-note-fold (owner, 2 Jan 2027, after the live readback of #8156).
// Two things the live page got wrong for the sentence he asked to be visible:
//   1. on a first phone visit the fixed consent card covered the tail of the account note at 375 and 360;
//   2. on a short desktop window (1280x720) the note's first line started below the fold.
// Both are spacing, and the landing's spacing lives in index.css, which jsdom cannot lay out. So the rules are
// pinned at the source that owns them, the way goalTheme.test.tsx and publicChromeTouchTargets.test.tsx pin
// theirs: the band-aware collapses exist, they resolve to today's spacing when no card is up, and they come
// after the base declarations they must win over.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(join(__dirname, "..", "..", "..", "index.css"), "utf8");

const block = (start: string, end: string): string => {
  const from = css.indexOf(start);
  const to = css.indexOf(end, from + start.length);
  expect(from, `missing block: ${start}`).toBeGreaterThan(-1);
  expect(to, `missing end of block: ${end}`).toBeGreaterThan(from);
  return css.slice(from, to);
};

describe("the landing pays the consent band on phones", () => {
  const phones = block("@media (max-width: 900px) {\n  .sw-landing section.sw-hero { padding-top: max(", "@media (max-width: 600px) {");

  it("collapses the hero's top padding by the published band, with a floor", () => {
    expect(phones).toContain(".sw-landing section.sw-hero { padding-top: max(8px, calc(44px - var(--sw-consent-height, 0px))); }");
  });

  it("collapses the heading's top margin and the bar's top margin by the band", () => {
    expect(phones).toMatch(/\.sw-landing \.sw-copy \.sw-heading \{ [^}]*margin-top: max\(0px, calc\(24px - var\(--sw-consent-height, 0px\)\)\)/);
    expect(phones).toContain(".sw-landing .sw-copy .sw-bar { margin-top: max(8px, calc(30px - var(--sw-consent-height, 0px))); }");
  });

  it("gives the heading the rest of the band, down to a readable floor", () => {
    // On a short phone the hero's own top spacing is already spent, so the heading is the only space left
    // above the note: it takes the band and stops at 28px.
    expect(phones).toMatch(/\.sw-landing \.sw-copy \.sw-heading \{ [^}]*font-size: max\(28px, calc\(clamp\(40px, 7\.2vw, 62px\) - var\(--sw-consent-height, 0px\)\)\)/);
  });

  it("keeps the 600px-and-below values, so a 360 phone resolves to today's numbers with no card", () => {
    const small = block("@media (max-width: 600px) {\n  .sw-landing section.sw-hero { padding-top: max(", "\n}\n\n/* LANDING-note-fold");
    expect(small).toContain(".sw-landing section.sw-hero { padding-top: max(8px, calc(36px - var(--sw-consent-height, 0px))); }");
    expect(small).toMatch(/\.sw-landing \.sw-copy \.sw-heading \{ [^}]*margin-top: max\(0px, calc\(16px - var\(--sw-consent-height, 0px\)\)\)/);
    expect(small).toMatch(/\.sw-landing \.sw-copy \.sw-heading \{ [^}]*font-size: max\(28px, calc\(clamp\(32px, 10\.26vw, 54px\) - var\(--sw-consent-height, 0px\)\)\)/);
  });

  it("resolves to today's spacing when no card is up", () => {
    // Every band-aware value falls back to 0px, so the calc reduces to the number it subtracts from.
    const bandRules = css.match(/calc\((?:44|36|30|24|16)px - var\(--sw-consent-height, 0px\)\)/g) ?? [];
    expect(bandRules.length).toBeGreaterThanOrEqual(5);
  });

  it("outranks the two later rules that beat it at equal specificity, without !important", () => {
    // Measured on the built bundle for #8319: `.sw-landing .sw-hero{padding-top:0}` and the max-height:820px
    // `.sw-landing .sw-heading{font-size:...}` both land after this block and won at equal specificity, so the
    // fix did nothing on phones. One extra class beats both wherever the bundler puts them.
    expect(phones).not.toContain("!important");
    expect(phones).toContain(".sw-landing section.sw-hero");
    expect(phones).toContain(".sw-landing .sw-copy .sw-heading");
    expect(phones).toContain(".sw-landing .sw-copy .sw-bar");
  });

  it("sits after the base declarations it must win over", () => {
    const base = css.indexOf(".sw-landing .sw-bar { max-width: 560px; margin-top: 30px; }");
    expect(base).toBeGreaterThan(-1);
    expect(css.indexOf("@media (max-width: 900px) {\n  .sw-landing section.sw-hero { padding-top: max(")).toBeGreaterThan(base);
  });
});

describe("the landing puts the account note inside the fold on a short desktop window", () => {
  it("tightens the hero's top padding only on short wide windows", () => {
    const short = block("@media (min-width: 901px) and (max-height: 820px) {", "\n}\n");
    expect(short).toContain(".sw-landing .sw-hero { padding-top: 40px; }");
  });

  it("leaves the lead, the field and the heading at their full size", () => {
    const short = block("@media (min-width: 901px) and (max-height: 820px) {", "\n}\n");
    expect(short).not.toMatch(/sw-bar-lead|sw-search-input|sw-search-bar|sw-heading|font-size/);
  });

  it("comes after the desktop hero padding it overrides", () => {
    const desktop = css.indexOf(".sw-landing .sw-hero{padding-top:76px}");
    expect(desktop).toBeGreaterThan(-1);
    expect(css.indexOf("@media (min-width: 901px) and (max-height: 820px) {")).toBeGreaterThan(desktop);
  });
});
