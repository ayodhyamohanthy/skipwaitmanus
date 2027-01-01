// BUG-5287: every Playwright config in e2e/ that spreads the base config must declare its own
// `outputDir`, and that folder must not be the base one and must not contain it or sit inside it.
//
// Playwright empties `outputDir` when a run starts. A config that inherits the base `./.results`
// therefore deletes the captures and reports every earlier run in the same CI job wrote. That is how
// shard 1 came to upload nothing on a green run: the no-show proof ran after the journeys and before
// the upload steps, wiped `e2e/.results`, and the perf-budget upload step then reported no file -
// a missing measurement that read exactly like a zero.
//
// A folder inside `./.results` is fine and is what the sibling configs already do: Playwright empties
// the folder it is given, not that folder's parent. What is not fine is sharing the base folder
// itself, naming a folder that contains it, or sharing one folder between two configs.
//
// The guard covers every config rather than the one that broke, because the next config to spread
// the base would reintroduce the same wipe in silence.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const E2E_DIR = path.resolve(import.meta.dirname, "..", "e2e");
const BASE_CONFIG = path.join(E2E_DIR, "playwright.config.ts");

/** Every Playwright config in e2e/ except the base itself. */
function playwrightConfigs(): string[] {
  return readdirSync(E2E_DIR)
    .filter(name => name.endsWith(".config.ts") && name !== "playwright.config.ts")
    .map(name => path.join(E2E_DIR, name))
    .filter(file => readFileSync(file, "utf8").includes('from "playwright/test"'));
}

/** The configs that inherit the base config's settings, which is what makes the shared folder dangerous. */
function spreadsBase(file: string): boolean {
  return readFileSync(file, "utf8").includes('from "./playwright.config"');
}

function isInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

describe("e2e Playwright configs", () => {
  it("has at least one config that spreads the base, so this guard cannot pass vacuously", () => {
    expect(playwrightConfigs().filter(spreadsBase).length).toBeGreaterThan(0);
  });

  it.each(playwrightConfigs().filter(spreadsBase).map(file => [path.basename(file), file] as const))(
    "%s declares its own outputDir, clear of the base folder",
    async (_name, file) => {
      const base = (await import(BASE_CONFIG)).default;
      const config = (await import(file)).default;

      expect(typeof base.outputDir).toBe("string");
      expect(typeof config.outputDir).toBe("string");

      const baseDir = path.resolve(E2E_DIR, base.outputDir as string);
      const ownDir = path.resolve(E2E_DIR, config.outputDir as string);

      expect(ownDir).not.toBe(baseDir);
      // Naming the base folder, or a folder that contains it, empties what the journeys wrote.
      expect(isInside(baseDir, ownDir)).toBe(false);
    },
  );
});
