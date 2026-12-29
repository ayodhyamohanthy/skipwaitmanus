#!/usr/bin/env node
// CI-pr-workflow-tests (29 Dec 2026): the tests a pull request must run because they READ a changed workflow file.
//
// A pull request runs `vitest run --changed=<base>`, which selects tests by their import graph. A test that reads
// .github/workflows/<file> with readFileSync never imports it, so a workflow-only change selects no test that
// asserts on it: #6752 added a job to deploy-pages.yml, all three of its unit shards were green, and main went red
// in scripts/requireGreenRelease.test.ts, which reads that file at runtime. D-1225 closed the same shape for a
// script a test spawns; this is the workflow-file half of it, and the same rule applies: select by what a test
// reads, and when nothing reads the changed file, say so loudly so the caller runs the full shard instead of
// taking a fast green.
//
// Usage:
//   node scripts/ciChangedWorkflowTests.mjs --base <commit>             # the test files to run, one per line
//   node scripts/ciChangedWorkflowTests.mjs --base <commit> --unmapped  # changed workflow files no test reads
// An unreadable base exits non-zero, so the CI step fails rather than reading as "nothing to run".
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isVitestTestFile } from "./ciChangedScriptTests.mjs";

/** A workflow file: the only files whose change this selection is about. */
export function isWorkflowFile(file) {
  return /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file);
}

/** The changed workflow files between base and HEAD, sorted. A deleted workflow still counts. */
export function changedWorkflowFiles({ base, git }) {
  return git(["diff", "--name-only", base, "HEAD"])
    .split("\n")
    .map(line => line.trim())
    .filter(file => file && isWorkflowFile(file))
    .sort();
}

/**
 * For each changed workflow file, the vitest tests that name it. A test names it by its full path or by its file
 * name, because nothing imports a YAML: the name in the test's own text is the only evidence that it reads it.
 * Selection errs towards running more tests, never fewer.
 * @returns {Map<string, string[]>} workflow file -> the tests that read it
 */
export function testsReadingWorkflows({ changed, files, read }) {
  const tests = files.filter(isVitestTestFile).sort();
  const text = new Map();
  const textOf = file => {
    if (!text.has(file)) {
      let body = "";
      try {
        body = read(file);
      } catch {
        body = "";
      }
      text.set(file, body);
    }
    return text.get(file);
  };
  const mapped = new Map();
  for (const workflow of changed) {
    const name = workflow.split("/").pop();
    mapped.set(workflow, tests.filter(test => {
      const body = textOf(test);
      return body.includes(workflow) || body.includes(name);
    }));
  }
  return mapped;
}

const run = args => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

function main(argv) {
  const baseAt = argv.indexOf("--base");
  const base = baseAt >= 0 ? argv[baseAt + 1] : "";
  const unmappedOnly = argv.includes("--unmapped");
  if (!base) throw new Error("--base <commit> is required");
  run(["cat-file", "-e", `${base}^{commit}`]);
  const changed = changedWorkflowFiles({ base, git: run });
  if (!changed.length) return;
  const files = run(["ls-files"]).split("\n").filter(Boolean);
  const mapped = testsReadingWorkflows({ changed, files, read: file => readFileSync(file, "utf8") });
  if (unmappedOnly) {
    for (const [workflow, tests] of mapped) if (!tests.length) console.log(workflow);
    return;
  }
  const selected = new Set();
  for (const tests of mapped.values()) for (const test of tests) selected.add(test);
  for (const test of [...selected].sort()) console.log(test);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`ciChangedWorkflowTests: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
