// @vitest-environment node
// BUG-3844: under prefers-reduced-motion: reduce the global rule set transition-duration: .01ms, so the
// box-shadow focus ring on an input interpolated from transparent and the keyboard walk's first-frame
// focus snapshot read a transparent ring ("focus indicator is missing"). Reduced motion runs no
// transition, so the ring appears at once.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(path.resolve(__dirname, "../../index.css"), "utf8");

describe("reduced-motion focus ring (BUG-3844)", () => {
  it("runs no transition under prefers-reduced-motion: reduce so a focus ring appears on the first frame", () => {
    expect(CSS).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \*, \*::before, \*::after \{ animation-duration: \.01ms !important; transition-duration: 0s !important; scroll-behavior: auto !important; \} \}/);
  });
});
