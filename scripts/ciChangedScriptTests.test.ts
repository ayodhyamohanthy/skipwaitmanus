// CI-changed-script-tests (D-1225, issue #5350): a branch push runs `vitest run --changed`, which follows imports
// only. A test that runs a script as a child process never imports it, so PR #5329 changed scripts/e2e-server.mjs,
// selected no test that runs it, went green and broke main. These tests pin the selection that closes that gap.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isVitestTestFile, mentionsOf, relativeImportsOf, selectSpawnedTests, spawnsProcess } from "./ciChangedScriptTests.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "scripts", "ciChangedScriptTests.mjs");

function repo() {
  const listed = spawnSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" });
  const files = new Set(listed.stdout.split("\n").filter(Boolean));
  return { files: [...files], exists: (file: string) => files.has(file), read: (file: string) => readFileSync(path.join(ROOT, file), "utf8") };
}

/** A small in-memory repository: path -> source. */
function fake(tree: Record<string, string>) {
  return { files: Object.keys(tree), exists: (file: string) => file in tree, read: (file: string) => tree[file] ?? "" };
}

describe("the issue's own example, on this repository", () => {
  it("a change to scripts/e2e-server.mjs alone selects scripts/migrationGateCleanup.test.ts", () => {
    const selected = selectSpawnedTests({ changed: ["scripts/e2e-server.mjs"], ...repo() });
    expect(selected).toContain("scripts/migrationGateCleanup.test.ts");
  });

  it("does not re-select a test whose own imports already hold the change: --changed runs it once", () => {
    // scripts/nextTask.test.ts imports ./nextTaskCore.mjs, so `vitest run --changed` already runs it.
    expect(readFileSync(path.join(ROOT, "scripts", "nextTask.test.ts"), "utf8")).toMatch(/from "\.\/nextTaskCore\.mjs"/);
    const selected = selectSpawnedTests({ changed: ["scripts/nextTaskCore.mjs"], ...repo() });
    expect(selected).not.toContain("scripts/nextTask.test.ts");
  });

  it("selects nothing for a change no test runs as a process", () => {
    expect(selectSpawnedTests({ changed: ["docs/plans/CI-changed-script-tests.md"], ...repo() })).toEqual([]);
    expect(selectSpawnedTests({ changed: [], ...repo() })).toEqual([]);
  });
});

describe("how a test names the script it runs", () => {
  const tree = {
    "scripts/tool.mjs": "export {};",
    "scripts/other.sh": "#!/bin/sh\n",
    "scripts/helper.ts": "export {};",
    "scripts/a.test.ts": 'spawnSync(process.execPath, ["./tool.mjs"]);',
    "server/b.test.ts": 'spawnSync(process.execPath, [path.join(ROOT, "../scripts/tool.mjs")]);',
    "server/c.test.ts": 'execFileSync("sh", ["scripts/other.sh"]);',
    "scripts/d.test.ts": 'const SUBJECT = path.join(ROOT, "scripts", "tool.mjs");\nconst run = () => spawnSync(process.execPath, [SUBJECT]);',
  };

  it("resolves ./x, scripts/x, ../scripts/x and a bare name joined onto the test's folder", () => {
    const { exists } = fake(tree);
    expect(mentionsOf('"./tool.mjs"', "scripts/a.test.ts", exists)).toEqual(["scripts/tool.mjs"]);
    expect(mentionsOf('"../scripts/tool.mjs"', "server/b.test.ts", exists)).toEqual(["scripts/tool.mjs"]);
    expect(mentionsOf("'scripts/other.sh'", "server/c.test.ts", exists)).toEqual(["scripts/other.sh"]);
    expect(mentionsOf('"tool.mjs"', "scripts/d.test.ts", exists)).toEqual(["scripts/tool.mjs"]);
    expect(mentionsOf('"tool.mjs"', "server/x.test.ts", exists)).toEqual(["scripts/tool.mjs"]);
  });

  it("counts only existing, non-test files under scripts/, never a template with a placeholder", () => {
    const { exists } = fake({ ...tree, "server/db.ts": "", "scripts/e.test.ts": "" });
    expect(mentionsOf('"server/db.ts" "./missing.mjs" "scripts/e.test.ts" `scripts/${id}.mjs`', "scripts/a.test.ts", exists)).toEqual([]);
  });

  it("selects every test that runs the changed script, whichever way it names it", () => {
    expect(selectSpawnedTests({ changed: ["scripts/tool.mjs"], ...fake(tree) })).toEqual(["scripts/a.test.ts", "scripts/d.test.ts", "server/b.test.ts"]);
    expect(selectSpawnedTests({ changed: ["scripts/other.sh"], ...fake(tree) })).toEqual(["server/c.test.ts"]);
  });
});

describe("what the spawned process loads", () => {
  it("follows the spawned script's own imports and the scripts a shell script runs", () => {
    const tree = {
      "scripts/run.sh": 'node "$(dirname "$0")/step.mjs"\n',
      "scripts/step.mjs": 'import { core } from "./stepCore.mjs";\nimport "../shared/rule.ts";',
      "scripts/stepCore.mjs": "export const core = 1;",
      "shared/rule.ts": "export {};",
      "scripts/run.test.ts": 'spawnSync("sh", ["scripts/run.sh"]);',
    };
    for (const changed of ["scripts/run.sh", "scripts/step.mjs", "scripts/stepCore.mjs", "shared/rule.ts"]) {
      expect(selectSpawnedTests({ changed: [changed], ...fake(tree) }), changed).toEqual(["scripts/run.test.ts"]);
    }
  });

  it("finds a script spawned by a helper module the test imports", () => {
    const tree = {
      "scripts/tool.mjs": "export {};",
      "scripts/harness.ts": 'export const run = () => spawnSync(process.execPath, ["./tool.mjs"]);',
      "scripts/h.test.ts": 'import { run } from "./harness";\nrun();',
    };
    expect(selectSpawnedTests({ changed: ["scripts/tool.mjs"], ...fake(tree) })).toEqual(["scripts/h.test.ts"]);
  });

  it("resolves relative, extensionless and @shared/@ alias imports", () => {
    const { exists } = fake({ "scripts/a.ts": "", "scripts/b.mjs": "", "shared/c.ts": "", "client/src/d.tsx": "", "scripts/e/index.ts": "" });
    const source = 'import "./a";\nimport x from "./b.mjs";\nexport * from "@shared/c";\nconst d = await import("@/d");\nconst e = require("./e");\nimport y from "vitest";';
    expect(relativeImportsOf(source, "scripts/x.test.ts", exists).sort()).toEqual(["client/src/d.tsx", "scripts/a.ts", "scripts/b.mjs", "scripts/e/index.ts", "shared/c.ts"]);
  });

  it("follows a script that a spawned script itself spawns", () => {
    const tree = {
      "scripts/outer.mjs": 'import { spawnSync } from "node:child_process";\nspawnSync(process.execPath, ["scripts/inner.mjs"]);',
      "scripts/inner.mjs": "export {};",
      "scripts/o.test.ts": 'execFileSync(process.execPath, ["scripts/outer.mjs"]);',
    };
    expect(selectSpawnedTests({ changed: ["scripts/inner.mjs"], ...fake(tree) })).toEqual(["scripts/o.test.ts"]);
  });

  it("adds nothing for a script only named in a comment or a string no process runs", () => {
    // shared/jobLevel.ts names scripts/relevel-catalog.ts in a comment; without this rule every test importing
    // it was selected whenever server/db.ts (which that script imports) changed.
    const tree = {
      "scripts/relevel.ts": 'import "../server/db.ts";',
      "server/db.ts": "export {};",
      "shared/level.ts": "// rebuilt by scripts/relevel.ts\nexport const level = 1;",
      "client/src/x.test.ts": 'import { level } from "@shared/level";',
      "scripts/y.test.ts": "// see scripts/relevel.ts\nexpect(1).toBe(1);",
      "scripts/namer.mjs": "// next it would call scripts/relevel.ts\nexport {};",
      "scripts/z.test.ts": 'spawnSync(process.execPath, ["scripts/namer.mjs"]);\nconst match = /x/.exec("x");',
    };
    expect(selectSpawnedTests({ changed: ["server/db.ts"], ...fake(tree) })).toEqual([]);
    expect(selectSpawnedTests({ changed: ["scripts/relevel.ts"], ...fake(tree) })).toEqual([]);
    expect(selectSpawnedTests({ changed: ["scripts/namer.mjs"], ...fake(tree) })).toEqual(["scripts/z.test.ts"]);
  });

  it("knows a process call from a regular expression's exec", () => {
    expect(spawnsProcess('const m = /x/.exec(text);', "scripts/a.ts")).toBe(false);
    for (const call of ["spawnSync(", "childProcess.spawnSync (", "execFileSync(", "spawn(", "fork(", "exec(", "execSync(", "execFile(", "new Worker("]) {
      expect(spawnsProcess(`${call}"node")`, "scripts/a.ts"), call).toBe(true);
    }
    expect(spawnsProcess("echo hi\n", "scripts/a.sh")).toBe(true);
  });

  it("survives an import cycle", () => {
    const tree = {
      "scripts/a.mjs": 'import "./b.mjs";',
      "scripts/b.mjs": 'import "./a.mjs";',
      "scripts/c.test.ts": 'spawnSync(process.execPath, ["./a.mjs"]);',
    };
    expect(selectSpawnedTests({ changed: ["scripts/b.mjs"], ...fake(tree) })).toEqual(["scripts/c.test.ts"]);
  });
});

describe("which files are tests", () => {
  it("mirrors the include list in vitest.config.ts", () => {
    const config = readFileSync(path.join(ROOT, "vitest.config.ts"), "utf8");
    expect(config).toContain('include: ["scripts/**/*.test.ts", "server/**/*.test.ts", "server/**/*.spec.ts", "shared/**/*.test.ts", "client/src/**/*.test.ts", "client/src/**/*.test.tsx", "e2e/devices/**/*.test.ts"]');
    for (const file of ["scripts/a.test.ts", "scripts/x/a.test.ts", "server/a.test.ts", "server/a.spec.ts", "shared/a.test.ts", "client/src/a.test.ts", "client/src/x/a.test.tsx", "e2e/devices/a.test.ts"]) {
      expect(isVitestTestFile(file), file).toBe(true);
    }
    for (const file of ["e2e/a.e2e.ts", "e2e/a.test.ts", "e2e/devices/a.e2e.ts", "client/a.test.ts", "design/x/sandbox-audit.test.ts", "scripts/a.test.mjs", "shared/a.spec.ts", "scripts/tool.mjs"]) {
      expect(isVitestTestFile(file), file).toBe(false);
    }
  });
});

describe("the command line", () => {
  it("prints nothing and exits 0 when the change spawns nothing", () => {
    const result = spawnSync(process.execPath, [CLI, "--base", "HEAD"], { cwd: ROOT, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
  });

  it("fails loudly on an unreadable base instead of selecting nothing", () => {
    const result = spawnSync(process.execPath, [CLI, "--base", "0000000000000000000000000000000000000000"], { cwd: ROOT, encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/ci-changed-script-tests: .*0000000000000000000000000000000000000000/);
  });

  it("refuses to run without a base", () => {
    const result = spawnSync(process.execPath, [CLI], { cwd: ROOT, encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/--base/);
  });
});

describe("the PR unit job runs the selection (.github/workflows/ci.yml)", () => {
  const ci = readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
  const step = ci.slice(ci.indexOf("      - name: Vitest\n"), ci.indexOf("      - name: Script tests and the tests that read docs"));

  it("keeps the full shard on main, the merge queue and an unreadable base", () => {
    expect(step).toContain('if [ "$FULL_SUITE" = "true" ] || [ -z "${BASE_SHA:-}" ] || ! git cat-file -e "${BASE_SHA}^{commit}" 2>/dev/null; then\n            pnpm vitest run --shard=${{ matrix.shard }}/${{ matrix.total }}\n          else');
  });

  it("runs the tests that spawn a changed script after --changed, in the same shard, and fails if the selection fails", () => {
    const branch = step.slice(step.indexOf("          else\n"), step.lastIndexOf("          fi\n"));
    const changed = branch.indexOf('pnpm vitest run --changed="$BASE_SHA" --passWithNoTests --shard=${{ matrix.shard }}/${{ matrix.total }}');
    const select = branch.indexOf('spawned=$(node scripts/ciChangedScriptTests.mjs --base "$BASE_SHA")');
    const run = branch.indexOf('pnpm vitest run --passWithNoTests --shard=${{ matrix.shard }}/${{ matrix.total }} "${spawned_tests[@]}"');
    expect(changed).toBeGreaterThan(-1);
    expect(select).toBeGreaterThan(changed);
    expect(run).toBeGreaterThan(select);
    // A failed selection fails the step under `set -e`; it never reads as "nothing to run".
    expect(step).toContain("set -euo pipefail");
    expect(branch).not.toMatch(/ciChangedScriptTests\.mjs[^\n]*\|\| true/);
  });
});
