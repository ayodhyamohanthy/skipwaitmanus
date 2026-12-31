// CI-pr-unit-changed-scripts (D-1242, issue #5350): the PR unit job runs `vitest run --changed` plus the tests
// that spawn a changed script (scripts/ciChangedScriptTests.mjs). A changed script under scripts/ that no test
// maps to — no test imports it and no test runs it as a child process — cannot be attributed to any test, so the
// job runs the full shard instead of a fast green. These tests pin that fail-closed rule and its CI wiring.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isScript, unmappedChangedScripts } from "./ciChangedScripts.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "scripts", "ciChangedScripts.mjs");

function repo() {
  const listed = spawnSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" });
  const files = new Set(listed.stdout.split("\n").filter(Boolean));
  const cache = new Map<string, string>();
  return {
    files: [...files],
    exists: (file: string) => files.has(file),
    read: (file: string) => {
      if (!cache.has(file)) cache.set(file, readFileSync(path.join(ROOT, file), "utf8"));
      return cache.get(file) ?? "";
    },
  };
}

const REPO = repo();

/** A small in-memory repository: path -> source. */
function fake(tree: Record<string, string>) {
  return { files: Object.keys(tree), exists: (file: string) => file in tree, read: (file: string) => tree[file] ?? "" };
}

describe("the issue's own example, on this repository", () => {
  it("a change to scripts/e2e-server.mjs alone is mapped: a test runs it as a process", () => {
    expect(unmappedChangedScripts({ changed: ["scripts/e2e-server.mjs"], ...REPO })).toEqual([]);
  }, 120_000);

  it("reports nothing for a change that is not a script", () => {
    expect(unmappedChangedScripts({ changed: ["docs/plans/CI-pr-unit-changed-scripts.md"], ...REPO })).toEqual([]);
    expect(unmappedChangedScripts({ changed: [], ...REPO })).toEqual([]);
  });
});

describe("what counts as mapped", () => {
  const tree = {
    "scripts/tool.mjs": "export {};",
    "scripts/helper.ts": "export {};",
    "scripts/unused.mjs": "export {};",
    "scripts/a.test.ts": 'spawnSync(process.execPath, ["./tool.mjs"]);',
    "scripts/b.test.ts": 'import { helper } from "./helper";\nhelper();',
    "server/c.test.ts": 'import { x } from "../scripts/helper";',
    "scripts/d.test.ts": 'spawnSync(process.execPath, ["scripts/outer.mjs"]);',
    "scripts/outer.mjs": 'import "./inner.mjs";',
    "scripts/inner.mjs": "export {};",
    "docs/readme.md": "# docs",
  };

  it("maps a script a test runs as a child process", () => {
    expect(unmappedChangedScripts({ changed: ["scripts/tool.mjs"], ...fake(tree) })).toEqual([]);
  });

  it("maps a script a test imports, directly or through a module", () => {
    expect(unmappedChangedScripts({ changed: ["scripts/helper.ts"], ...fake(tree) })).toEqual([]);
  });

  it("maps a script a spawned script imports", () => {
    expect(unmappedChangedScripts({ changed: ["scripts/inner.mjs"], ...fake(tree) })).toEqual([]);
  });

  it("reports a changed script no test imports or runs", () => {
    expect(unmappedChangedScripts({ changed: ["scripts/unused.mjs"], ...fake(tree) })).toEqual(["scripts/unused.mjs"]);
  });

  it("reports only the unmapped scripts when a change touches both", () => {
    expect(unmappedChangedScripts({ changed: ["scripts/tool.mjs", "scripts/unused.mjs"], ...fake(tree) })).toEqual(["scripts/unused.mjs"]);
  });

  it("ignores non-script changes and test files", () => {
    expect(unmappedChangedScripts({ changed: ["docs/readme.md", "scripts/a.test.ts"], ...fake(tree) })).toEqual([]);
  });

  it("treats a deleted script a test still names as mapped", () => {
    const { exists, read } = fake(tree);
    const deleted = { files: Object.keys(tree).filter((file) => file !== "scripts/tool.mjs"), exists: (file: string) => file !== "scripts/tool.mjs" && exists(file), read };
    expect(unmappedChangedScripts({ changed: ["scripts/tool.mjs"], ...deleted })).toEqual([]);
  });
});

describe("which files are scripts", () => {
  it("takes non-test scripts under scripts/ only", () => {
    for (const file of ["scripts/tool.mjs", "scripts/run.sh", "scripts/helper.ts", "scripts/x/y.cjs"]) {
      expect(isScript(file), file).toBe(true);
    }
    for (const file of ["scripts/a.test.ts", "scripts/a.spec.ts", "server/tool.ts", "scripts/data.json", "scripts/readme.md"]) {
      expect(isScript(file), file).toBe(false);
    }
  });
});

describe("the command line", () => {
  it("prints nothing and exits 0 when the change has no unmapped script", () => {
    const result = spawnSync(process.execPath, [CLI, "--base", "HEAD"], { cwd: ROOT, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toBe("");
  }, 120_000);

  it("fails loudly on an unreadable base instead of reading as mapped", () => {
    const result = spawnSync(process.execPath, [CLI, "--base", "0000000000000000000000000000000000000000"], { cwd: ROOT, encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/ci-changed-scripts: .*0000000000000000000000000000000000000000/);
  });

  it("refuses to run without a base", () => {
    const result = spawnSync(process.execPath, [CLI], { cwd: ROOT, encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/--base/);
  });
});

describe("the PR unit job runs the fail-closed check (.github/workflows/ci.yml)", () => {
  const ci = readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
  const step = ci.slice(ci.indexOf("      - name: Vitest\n"), ci.indexOf("      - name: Script tests and the tests that read docs"));

  it("runs the full shard when a changed script is unmapped", () => {
    expect(step).toContain('unmapped=$(node scripts/ciChangedScripts.mjs --base "$BASE_SHA")');
    expect(step).toMatch(/if \[ -n "\$unmapped" \]; then\n\s+echo "Changed scripts no test maps to:[^\n]*\n\s+FULL_SUITE=true\n\s+fi/);
    // Setting FULL_SUITE=true reuses the step's existing full-shard branch, so the pinned vitest command list
    // (scripts/ciMarkerSkip.test.ts) stays exactly as it was.
    expect(step).toContain('if [ "$FULL_SUITE" = "true" ] || [ -z "${BASE_SHA:-}" ] || ! git cat-file -e "${BASE_SHA}^{commit}" 2>/dev/null; then\n            pnpm vitest run --shard=${{ matrix.shard }}/${{ matrix.total }}\n          else');
  });

  it("keeps the changed run and the spawned-script selection in the mapped branch", () => {
    const unmappedAt = step.indexOf('unmapped=$(node scripts/ciChangedScripts.mjs --base "$BASE_SHA")');
    const changed = step.indexOf('pnpm vitest run --changed="$BASE_SHA" --passWithNoTests --shard=${{ matrix.shard }}/${{ matrix.total }}');
    const select = step.indexOf('spawned=$(node scripts/ciChangedScriptTests.mjs --base "$BASE_SHA")');
    expect(unmappedAt).toBeGreaterThan(-1);
    expect(changed).toBeGreaterThan(unmappedAt);
    expect(select).toBeGreaterThan(changed);
    expect(step).toContain("set -euo pipefail");
    expect(step).not.toMatch(/ciChangedScripts\.mjs[^\n]*\|\| true/);
  });
});
