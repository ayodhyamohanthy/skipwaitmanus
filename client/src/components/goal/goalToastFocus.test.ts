// @vitest-environment node
// BUG-3109: Sonner transitions box-shadow over 200 ms, so a keyboard focus measured on its first
// frame showed a transparent ring on the toast and its action button. The goal scope gives the
// toast, its action button and its close button the goal focus ring with no transition delay.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(path.resolve(__dirname, "../../index.css"), "utf8");

describe("goal toast focus ring", () => {
  it("gives the toast, its action button and its close button an immediate visible ring", () => {
    expect(CSS).toMatch(/\.g-scope \[data-sonner-toast\]:focus-visible,\s*\n\.g-scope \[data-sonner-toast\]\[data-styled='true'\] \[data-button\]:focus-visible,\s*\n\.g-scope \[data-sonner-toast\]\[data-styled='true'\] \[data-close-button\]:focus-visible \{ box-shadow: var\(--g-focus-ring\); transition: none; \}/);
  });
});
