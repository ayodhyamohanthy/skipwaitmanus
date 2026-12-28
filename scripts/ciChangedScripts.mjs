#!/usr/bin/env node
// CI-pr-unit-changed-scripts (D-1242, issue #5350): fail-closed guard for the PR unit job's changed-script
// selection. The job runs `vitest run --changed=<base>` plus the tests that spawn a changed script
// (scripts/ciChangedScriptTests.mjs). A changed script under scripts/ that no test maps to — no test imports it
// and no test runs it as a child process — cannot be attributed to any test, so the job runs the full shard
// instead of a fast green.
//
// Usage: node scripts/ciChangedScripts.mjs --base <commit>
// Prints the unmapped changed script paths, one per line; prints nothing when every changed script is mapped.
// An unreadable base exits non-zero, so the CI step fails rather than reading as "nothing to run".
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isVitestTestFile, mentionsOf, relativeImportsOf, spawnsProcess } from "./ciChangedScriptTests.mjs";

const isTestName = (file) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
const isCode = (file) => /\.(?:mjs|cjs|js|ts|tsx|mts|cts|sh)$/.test(file);

/** A non-test script under scripts/: a file a test can import or run as a child process. */
export function isScript(file) {
  return file.startsWith("scripts/") && /\.(?:mjs|cjs|js|ts|sh)$/.test(file) && !isTestName(file);
}

/**
 * Every file at least one vitest test reaches: its own import graph (what `vitest --changed` selects) and the
 * scripts it runs as a child process, following a spawned script's own imports and the scripts it starts (what
 * scripts/ciChangedScriptTests.mjs adds). A changed script in this set is mapped to a test.
 */
export function mappedFiles({ files, exists, read }) {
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
    if (!importMemo.has(file)) importMemo.set(file, relativeImportsOf(source(file), file, exists));
    return importMemo.get(file);
  };
  const mentionMemo = new Map();
  const scriptsNamedBy = (file) => {
    if (!mentionMemo.has(file)) {
      const text = source(file);
      mentionMemo.set(file, spawnsProcess(text, file) ? mentionsOf(text, file, exists) : []);
    }
    return mentionMemo.get(file);
  };
  const mapped = new Set();
  for (const test of files.filter(isVitestTestFile)) {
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
    for (const file of imported) mapped.add(file);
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
      for (const item of [...importsOf(file), ...scriptsNamedBy(file)]) {
        if (!spawned.has(item)) {
          spawned.add(item);
          spawnQueue.push(item);
        }
      }
    }
    for (const file of spawned) mapped.add(file);
  }
  return mapped;
}

/** The changed scripts under scripts/ that no test maps to: no test imports them and no test runs them. */
export function unmappedChangedScripts({ changed, files, exists, read }) {
  const changedScripts = changed.filter(isScript);
  if (!changedScripts.length) return [];
  const changedSet = new Set(changed);
  // A deleted or renamed script still counts as named, so the test that runs its old path is mapped.
  const known = (file) => exists(file) || changedSet.has(file);
  const mapped = mappedFiles({ files, exists: known, read });
  return changedScripts.filter((script) => !mapped.has(script));
}

function git(args, cwd) {
  return execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

export function main(argv = process.argv.slice(2)) {
  const at = argv.indexOf("--base");
  const base = at >= 0 ? argv[at + 1] ?? "" : "";
  if (!base || base.startsWith("--")) {
    console.error("ci-changed-scripts: usage: node scripts/ciChangedScripts.mjs --base <commit>");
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
    console.error(`ci-changed-scripts: cannot compare with base ${base}: ${detail}`);
    return 1;
  }
  const unmapped = unmappedChangedScripts({
    changed,
    files: [...listed],
    exists: (file) => listed.has(file),
    read: (file) => readFileSync(path.join(root, file), "utf8"),
  });
  if (unmapped.length) process.stdout.write(`${unmapped.join("\n")}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
