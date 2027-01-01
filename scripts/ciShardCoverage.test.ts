// @vitest-environment node
// GATE-unit-shards (D-351) partition: every test file the suite collects belongs to a shard, and the selector the
// CI job uses to add tests by hand knows the same set. A test file outside the include list is a file no shard
// ever runs, which is a silent hole of the same kind as a selective-shard green.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { isVitestTestFile } from "./ciChangedScriptTests.mjs";

const config = readFileSync(new URL("../vitest.config.ts", import.meta.url), "utf8");
const includeBlock = /include:\s*\[([^\]]+)\]/.exec(config)?.[1] ?? "";
const patterns = [...includeBlock.matchAll(/"([^"]+)"/g)].map(m => m[1]);
const files = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter(Boolean);

/**
 * GitHub-style glob. A double star followed by a slash crosses folders and may match none of them, so the
 * scripts pattern also matches a test file sitting directly in scripts/. A single star stays inside one folder.
 */
export const globToRegExp = (glob: string): RegExp => {
  let out = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else out += "[^/]*";
    } else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`${out}$`);
};
const inSuite = (file: string) => patterns.some(p => globToRegExp(p).test(file));

describe("the unit shard partition", () => {
  it("reads an include list from vitest.config.ts", () => {
    expect(patterns.length).toBeGreaterThan(0);
  });

  it("collects every file the changed-test selector would add", () => {
    // The selector hands vitest paths by hand; one it names that the include list misses is a test that never runs.
    const named = files.filter(f => isVitestTestFile(f) && f.startsWith("scripts/"));
    expect(named.length).toBeGreaterThan(0);
    const outside = named.filter(f => !inSuite(f));
    expect(outside).toEqual([]);
  });

  it("has no collected test file the selector does not know", () => {
    // And the other direction: a file the suite collects that the selector would never name is the same hole.
    const collected = files.filter(inSuite);
    expect(collected.length).toBeGreaterThan(0);
    const unknown = collected.filter(f => !isVitestTestFile(f));
    expect(unknown).toEqual([]);
  });
});
