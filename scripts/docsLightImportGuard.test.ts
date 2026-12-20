import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isDocsOnlyPath } from "./classifyCiChange.mjs";

/**
 * CI-docs-light-main: the safety argument for skipping tsc and the production build on a docs-only
 * commit is that no build imports a file the docs-light allow-list admits. That was a sentence in a
 * packet until this test; a sentence decays the first time someone imports a research JSON to render a
 * chart. Measured 21 Dec 2026: the only files under docs/, design/ or research/ that any source imports
 * are `design/goal-ui/content.json` (by `shared/shareImpactCard.ts`, `shared/i18n/catalog.ts` and
 * `client/src/pages/CompanyClaim.tsx`), and that path is NOT on the allow-list - only `.md` under
 * `design/` and `research/` is - so a change to it already runs the full suite. This test keeps it that
 * way: the day someone imports an admitted path, or aliases one of those folders, it fails and the skip
 * set has to shrink to what is actually safe.
 */
const root = fileURLToPath(new URL("../", import.meta.url));
const SOURCE_DIRS = ["client/src", "server", "shared", "src"];
const SOURCE_FILE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;

function sourceFiles(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(join(root, dir));
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const path = join(dir, entry);
    let stat;
    try {
      stat = statSync(join(root, path));
    } catch {
      continue;
    }
    if (stat.isDirectory()) sourceFiles(path, out);
    else if (SOURCE_FILE.test(entry)) out.push(path);
  }
  return out;
}

/** Repo-relative targets of every relative import in the source tree. */
function admittedImports() {
  const found: Array<{ from: string; to: string }> = [];
  for (const file of SOURCE_DIRS.flatMap((dir) => sourceFiles(dir))) {
    const text = readFileSync(join(root, file), "utf8");
    for (const match of text.matchAll(SPECIFIER)) {
      const specifier = match[1];
      if (!specifier.startsWith(".")) continue;
      const target = relative(root, resolve(root, file, "..", specifier)).split("\\").join("/");
      if (isDocsOnlyPath(target)) found.push({ from: file, to: target });
    }
  }
  return found;
}

describe("no build imports a file the docs-light path would skip", () => {
  it("finds no source import of an admitted docs-only path", () => {
    expect(admittedImports()).toEqual([]);
  });

  it("keeps the known build input out of the allow-list", () => {
    // design/goal-ui/content.json is imported by production code, so it must never be docs-only.
    expect(isDocsOnlyPath("design/goal-ui/content.json")).toBe(false);
    expect(isDocsOnlyPath("design/goal-ui/content.md")).toBe(true);
    expect(isDocsOnlyPath("docs/plans/assignments.json")).toBe(true);
  });

  it("has no build alias pointing at docs/, design/ or research/", () => {
    const configs = ["tsconfig.json", "vite.config.ts", "vitest.config.ts"];
    const offenders: string[] = [];
    for (const config of configs) {
      let text: string;
      try {
        text = readFileSync(join(root, config), "utf8");
      } catch {
        continue;
      }
      for (const line of text.split("\n")) {
        if (!/["'][^"']*\/(?:docs|design|research)\//.test(line)) continue;
        if (/paths|alias|["']@/i.test(line)) offenders.push(`${config}: ${line.trim()}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
