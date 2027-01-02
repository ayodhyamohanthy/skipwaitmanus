#!/usr/bin/env node
// CI-changed-script-tests (D-1225, issue #5350): the tests a branch push must run because they run a changed
// script as a child process.
//
// A branch push runs `vitest run --changed=<base>` (.github/workflows/ci.yml), which selects tests by their
// import graph. A test that spawns a script (spawnSync, execFileSync, spawn) never imports it, so a change to
// that script selected no test that runs it: PR #5329 changed scripts/e2e-server.mjs, every check passed, and
// main went red in scripts/migrationGateCleanup.test.ts.
//
// This lists, one per line, every vitest test file that runs a script under scripts/ which the change touches:
// the test (or a helper module it imports) both names the script and starts a process, or the change is in what
// the spawned script itself loads (its own imports and the scripts it starts). A test whose own import graph already holds a changed file is left out:
// `--changed` runs it, and running it twice would only cost time. Selection errs towards running more.
//
// Usage: node scripts/ciChangedScriptTests.mjs --base <commit>
// Prints nothing when no test runs a changed script. An unreadable base exits non-zero, so the CI step fails
// rather than reading as "nothing to run".
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** The include list in vitest.config.ts, as one test (pinned against the config by the tests). */
export function isVitestTestFile(file) {
  return /^(?:scripts|server|shared)\/.+\.test\.ts$/.test(file)
    || /^server\/.+\.spec\.ts$/.test(file)
    || /^client\/src\/.+\.test\.tsx?$/.test(file)
    || /^e2e\/devices\/.+\.test\.ts$/.test(file);
}

const isTestName = (file) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
const isScript = (file) => file.startsWith("scripts/") && /\.(?:mjs|cjs|js|ts|sh)$/.test(file) && !isTestName(file);
const isCode = (file) => /\.(?:mjs|cjs|js|ts|tsx|mts|cts|sh)$/.test(file);
/** A path-like word ending in a script extension: "./x.mjs", "scripts/x.sh", "../scripts/x.mjs", a bare "x.mjs". */
const SCRIPT_TOKEN = /[\w./-]*[\w-]\.(?:mjs|cjs|js|ts|sh)\b/g;
const IMPORT = /\b(?:from|import)\s*\(?\s*["']([^"'\n]+)["']|\brequire\s*\(\s*["']([^"'\n]+)["']/g;
const IMPORT_EXTENSIONS = [".ts", ".tsx", ".mjs", ".js", ".cjs", ".mts"];
/** A child-process or worker call; a bare `exec(` only, since `/re/.exec(` is a regular expression. */
const PROCESS_CALL = /\b(?:spawnSync|spawn|execFileSync|execFile|execSync|fork|execa)\s*\(|(?<![.\w$])exec\s*\(|\bnew\s+Worker\s*\(/;

/**
 * Whether a file starts other processes, so the scripts it names can run. A shell script runs what it names; a
 * module only when it calls spawn, exec, fork or a worker. A script merely named in a comment or a string that no
 * process runs is not a dependency.
 */
export function spawnsProcess(text, file) {
  return file.endsWith(".sh") || PROCESS_CALL.test(text);
}

/**
 * The scripts a file names: each path-like word that resolves, from the repository root or from the file's own
 * folder (a bare name also from scripts/), to an existing non-test file under scripts/. A template with a
 * placeholder names nothing, because the word stops at the placeholder.
 */
export function mentionsOf(text, fromFile, exists) {
  const dir = path.posix.dirname(fromFile);
  const found = new Set();
  for (const [raw] of text.matchAll(SCRIPT_TOKEN)) {
    const token = raw.replace(/^\/+/, "");
    const relative = token.startsWith("./") || token.startsWith("../");
    const candidates = relative ? [path.posix.join(dir, token)] : [path.posix.normalize(token), path.posix.join(dir, token)];
    if (!token.includes("/")) candidates.push(path.posix.join("scripts", token));
    for (const candidate of candidates) {
      if (candidate !== fromFile && isScript(candidate) && exists(candidate)) found.add(candidate);
    }
  }
  return [...found].sort();
}

function resolveImport(specifier, fromFile, exists) {
  let base;
  if (specifier.startsWith("./") || specifier.startsWith("../")) base = path.posix.join(path.posix.dirname(fromFile), specifier);
  else if (specifier.startsWith("@shared/")) base = `shared/${specifier.slice("@shared/".length)}`;
  else if (specifier.startsWith("@/")) base = `client/src/${specifier.slice("@/".length)}`;
  else return null;
  const candidates = [base];
  if (/\.js$/.test(base)) candidates.push(base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"));
  for (const extension of IMPORT_EXTENSIONS) candidates.push(`${base}${extension}`);
  for (const extension of IMPORT_EXTENSIONS) candidates.push(`${base}/index${extension}`);
  return candidates.find((candidate) => exists(candidate)) ?? null;
}

/** The repository files a module imports: relative specifiers and the @shared/ and @/ aliases; packages are skipped. */
export function relativeImportsOf(text, fromFile, exists) {
  const found = new Set();
  for (const match of text.matchAll(IMPORT)) {
    const resolved = resolveImport(match[1] ?? match[2], fromFile, exists);
    if (resolved && resolved !== fromFile) found.add(resolved);
  }
  return [...found];
}

/**
 * The vitest test files to run for `changed` that `vitest --changed` would not select: a test is chosen when a
 * changed file is reachable from it through a script it names (or a helper it imports names), and not through
 * its own imports alone.
 */
export function selectSpawnedTests({ changed, files, exists, read }) {
  const changedSet = new Set(changed);
  if (!changedSet.size) return [];
  // A deleted or renamed script still counts as named, so the test that runs its old path is selected.
  const known = (file) => exists(file) || changedSet.has(file);
  const sources = new Map();
  const source = (file) => {
    if (!sources.has(file)) {
      let text = "";
      if (isCode(file)) {
        try {
          text = read(file);
        } catch {
          text = "";
        }
      }
      sources.set(file, text);
    }
    return sources.get(file);
  };
  const importMemo = new Map();
  const importsOf = (file) => {
    if (!importMemo.has(file)) importMemo.set(file, relativeImportsOf(source(file), file, known));
    return importMemo.get(file);
  };
  const mentionMemo = new Map();
  const scriptsNamedBy = (file) => {
    if (!mentionMemo.has(file)) {
      const text = source(file);
      mentionMemo.set(file, spawnsProcess(text, file) ? mentionsOf(text, file, known) : []);
    }
    return mentionMemo.get(file);
  };

  const selected = [];
  for (const test of files.filter(isVitestTestFile).sort()) {
    // What vitest's own import graph already covers: the test and everything it imports.
    const imported = new Set([test]);
    const importQueue = [test];
    while (importQueue.length) {
      for (const next of importsOf(importQueue.pop())) {
        if (!imported.has(next)) {
          imported.add(next);
          importQueue.push(next);
        }
      }
    }
    if ([...imported].some((file) => changedSet.has(file))) continue;

    // What the spawned processes load: each script named by a file that starts a process (the test or a module
    // it imports), then everything a spawned file imports and the scripts it in turn starts.
    const spawned = new Set();
    const spawnQueue = [];
    for (const file of imported) {
      for (const script of scriptsNamedBy(file)) {
        if (!spawned.has(script)) {
          spawned.add(script);
          spawnQueue.push(script);
        }
      }
    }
    while (spawnQueue.length) {
      const file = spawnQueue.pop();
      const next = [...importsOf(file), ...scriptsNamedBy(file)];
      for (const item of next) {
        if (!spawned.has(item)) {
          spawned.add(item);
          spawnQueue.push(item);
        }
      }
    }
    if ([...spawned].some((file) => changedSet.has(file))) selected.push(test);
  }
  return selected;
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

export function main(argv = process.argv.slice(2)) {
  const at = argv.indexOf("--base");
  const base = at >= 0 ? argv[at + 1] ?? "" : "";
  if (!base || base.startsWith("--")) {
    console.error("ci-changed-script-tests: usage: node scripts/ciChangedScriptTests.mjs --base <commit>");
    return 2;
  }
  let root;
  let changed;
  let listed;
  try {
    root = git(["rev-parse", "--show-toplevel"]).trim();
    git(["cat-file", "-e", `${base}^{commit}`], root);
    changed = git(["diff", "--name-only", "--no-renames", base], root).split("\n").filter(Boolean);
    listed = new Set(git(["ls-files"], root).split("\n").filter(Boolean));
  } catch (error) {
    const detail = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.error(`ci-changed-script-tests: cannot compare with base ${base}: ${detail}`);
    return 1;
  }
  const selected = selectSpawnedTests({
    changed,
    files: [...listed],
    exists: (file) => listed.has(file),
    read: (file) => readFileSync(path.join(root, file), "utf8"),
  });
  if (selected.length) process.stdout.write(`${selected.join("\n")}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
