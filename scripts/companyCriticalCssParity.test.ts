// PERF-explore-company-lcp: the guard for the guard. scripts/check-company-critical-css.mjs runs the comparison in
// scripts/companyCriticalCssParity.mjs against the stylesheet `pnpm build` just produced; these tests prove the
// comparison itself is sound, including the failure it exists for - a declaration that moves in the sheet while the
// inlined copy stays stale - because a check that has only ever been seen to pass is not a check.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  canonicalSelector, compareInlineToSheet, declarations, normalizeChain, parseInlineCss, parseSheet, splitTopLevel,
} from "./companyCriticalCssParity.mjs";

const compare = (inline: string, sheet: string) => compareInlineToSheet(parseInlineCss(inline), parseSheet(sheet));

describe("splitTopLevel", () => {
  it("splits on top-level separators only", () => {
    expect(splitTopLevel(".a, .b:is(.c,.d), [data-x=\"1,2\"] .e")).toEqual([".a", ".b:is(.c,.d)", "[data-x=\"1,2\"] .e"]);
    expect(splitTopLevel("margin:0;background:url(\"a;b.png\")", ";")).toEqual(["margin:0", "background:url(\"a;b.png\")"]);
  });
});

describe("parseSheet", () => {
  it("walks @layer, @media and @property instead of reading only the top level", () => {
    const sheet = parseSheet([
      "@layer properties{@supports (color:red){*,:before,:after,::backdrop{--tw-leading:initial}}}",
      "@layer base{h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}}",
      "@layer utilities{@media(hover:hover){.hover\\:underline:hover{text-decoration-line:underline}}}",
      "@property --tw-leading{syntax:\"*\";inherits:false;initial-value:initial}",
      "@keyframes spin{to{transform:rotate(1turn)}}",
    ].join(""));
    expect([...sheet.rules.keys()]).toEqual([
      "|*,::backdrop,:after,:before",
      "|h1,h2,h3,h4,h5,h6",
      "@media(hover:hover)|.hover\\:underline:hover",
    ]);
    expect(sheet.rules.get("|h1,h2,h3,h4,h5,h6")).toEqual(new Map([["font-size", "inherit"], ["font-weight", "inherit"]]));
    expect(sheet.properties.get("--tw-leading")).toBe("initial");
  });

  it("treats a selector list as a set and a condition as whitespace-insensitive", () => {
    expect(canonicalSelector("h1, h2,h3")).toBe("h1,h2,h3");
    expect(normalizeChain(["@media (min-width: 40.0625rem)"])).toBe(normalizeChain(["@media(min-width:40.0625rem)"]));
  });
});

describe("compareInlineToSheet", () => {
  const SHEET = [
    "@layer base{*,:after,:before,::backdrop{box-sizing:border-box;margin:0;padding:0}}",
    "@layer base{h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}}",
    "@layer utilities{.mt-2{margin-top:calc(var(--spacing)*2)}.text-g-body{font-size:16px;line-height:24px}}",
    "@layer utilities{@media(hover:hover){.hover\\:underline:hover{text-decoration-line:underline}}}",
    ":root{--spacing:.25rem}",
    "@property --tw-leading{syntax:\"*\";inherits:false;initial-value:initial}",
  ].join("");

  it("passes when the copy says what the sheet says", () => {
    const { checked, problems } = compare([
      ":root{--spacing:.25rem;--tw-leading:initial}",
      "*{box-sizing:border-box;margin:0;padding:0}",
      "h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}",
      ".mt-2{margin-top:calc(var(--spacing)*2)}",
      ".text-g-body{font-size:16px;line-height:24px}",
      "@media(hover:hover){.hover\\:underline:hover{text-decoration-line:underline}}",
    ].join(""), SHEET);
    expect(problems).toEqual([]);
    expect(checked).toBe(6);
  });

  it("fails when a class declaration moves in the sheet and the copy stays stale", () => {
    const { problems } = compare(".text-g-body{font-size:16px;line-height:24px}", SHEET.replace("font-size:16px", "font-size:17px"));
    expect(problems).toEqual([expect.objectContaining({
      selector: ".text-g-body",
      kind: "drift",
      detail: expect.stringContaining('font-size: inlined as "16px", the sheet says "17px"'),
    })]);
  });

  it("fails when a base element rule moves in the sheet", () => {
    const { problems } = compare("h1,h2,h3,h4,h5,h6{font-size:inherit;font-weight:inherit}", SHEET.replace("font-weight:inherit", "font-weight:500"));
    expect(problems).toEqual([expect.objectContaining({
      selector: "h1,h2,h3,h4,h5,h6",
      kind: "drift",
      detail: expect.stringContaining('font-weight: inlined as "inherit", the sheet says "500"'),
    })]);
  });

  it("fails when the sheet renames a base selector the copy still carries", () => {
    // The live drift on 28 Dec 2026: the sheet's heading reset is h1-h6 and its list reset is ol,ul,menu, and the
    // copy said h1-h5 and ol,ul.
    expect(compare("h1,h2,h3,h4,h5{font-size:inherit;font-weight:inherit}", SHEET).problems)
      .toEqual([expect.objectContaining({ selector: "h1,h2,h3,h4,h5", kind: "missing" })]);
  });

  it("fails when the sheet applies a rule under a condition the copy dropped", () => {
    const { problems } = compare(".hover\\:underline:hover{text-decoration-line:underline}", SHEET);
    expect(problems).toEqual([expect.objectContaining({ selector: ".hover\\:underline:hover", kind: "missing" })]);
  });

  it("fails when a class rule omits a declaration the sheet now makes", () => {
    const { problems } = compare(".mt-2{margin-top:calc(var(--spacing)*2)}", SHEET.replace(".mt-2{margin-top:calc(var(--spacing)*2)}", ".mt-2{margin-top:calc(var(--spacing)*2);margin-bottom:0}"));
    expect(problems).toEqual([expect.objectContaining({ selector: ".mt-2", kind: "incomplete", detail: expect.stringContaining("margin-bottom") })]);
  });

  it("reports every inlined rule once, so a stale rule cannot hide behind a matching one", () => {
    const { problems } = compare(":root{--spacing:.5rem}", SHEET);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toEqual(expect.objectContaining({ kind: "drift", detail: expect.stringContaining("--spacing") }));
  });
});

// The same comparison against a real built sheet, when one is on disk: COMPANY_SEO_BUILT_CSS=<path> pnpm vitest run
// scripts/companyCriticalCssParity.test.ts. The production build job runs scripts/check-company-critical-css.mjs for
// the same thing on every build; this is the local door to it.
const builtSheet = process.env.COMPANY_SEO_BUILT_CSS;
describe.skipIf(!builtSheet)("the inlined constant against a real built sheet", () => {
  it("agrees with every rule it carries", () => {
    const source = readFileSync(new URL("../shared/companySeoCriticalCss.ts", import.meta.url), "utf8")
      .replace(/^export /gm, "").split(/\n(?=function )/)[0];
    const css = new Function(`${source}\nreturn COMPANY_SEO_CRITICAL_CSS;`)() as string;
    const { problems } = compareInlineToSheet(parseInlineCss(css), parseSheet(readFileSync(builtSheet as string, "utf8")));
    expect(problems).toEqual([]);
  });
});
