#!/usr/bin/env node
// CI-pr-boundary-audits (29 Dec 2026): the import-graph audits a pull request must run whenever it touches
// client/src/pages or client/src/components.
//
// A pull request runs `vitest run --changed=<base>`, which selects tests by their own import graph. The boundary
// audits do not import what they judge: they walk the graph themselves with readFileSync, so a pull request that
// adds or moves a module under client/src/pages selects no audit that would see it. #6770 did exactly that - it
// added a module under pages/jobs, all three unit shards were green on a selection of about 262 of the suite's
// 35,313 tests, and main went red in goalPagesBoundary.test.ts and goalBoundary.test.ts. That is the same shape as
// D-1225 (a test that spawns a script) and CI-pr-workflow-tests (a test that reads a YAML): the gate answered a
// narrower question than main asks. A new file changes the graph, and the graph is what these audits check, so no
// file-selection heuristic can predict them - they run on the directory, not on the selection.
//
// The full suite still does not run on a pull request: this adds two files to a pull request that touches those
// directories and nothing to any other.
//
// Usage: node scripts/ciChangedBoundaryTests.mjs --base <commit>
// Prints the audits to run, one per line, and nothing when the change touches neither directory. An unreadable base
// exits non-zero, so the CI step fails rather than reading as "nothing to run".
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

/**
 * The import-graph audits that must run on every change to a page or a component. All four read source text or walk
 * imports with readFileSync instead of importing what they judge, which is why --changed can miss every one of them.
 * This list is the whole gate: a new graph audit belongs here, and the test pins that each file exists and that
 * vitest's include list holds it.
 */
export const BOUNDARY_AUDITS = [
  "client/src/test/goalPagesBoundary.test.ts",
  "client/src/components/goal/goalBoundary.test.ts",
  "client/src/pages/jobs/jobsFiltersSheetBoundary.test.ts",
  "client/src/components/goal/wrapper/appWrapperBoundary.test.ts",
];

/** The trees whose change can move the import graph an audit walks. */
export const AUDITED_TREES = ["client/src/pages/", "client/src/components/"];

/** Whether any changed path sits in a tree the audits walk. */
export function touchesAuditedTree(changed) {
  return changed.some(file => AUDITED_TREES.some(tree => file.startsWith(tree)));
}

/** The audits to run for a change: all of them when a page or a component moved, none otherwise. */
export function boundaryAuditsFor({ changed }) {
  return touchesAuditedTree(changed) ? [...BOUNDARY_AUDITS] : [];
}

const git = args => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/**
 * @param argv the process arguments
 * @param run git, injectable so the selection can be tested without a repository
 * @param write stdout, injectable for the same reason
 * @returns the exit code: 0 when the comparison ran, 1 when the base is unreadable, 2 on a usage error
 */
export function main(argv, run = git, write = chunk => process.stdout.write(chunk)) {
  const baseAt = argv.indexOf("--base");
  const base = baseAt >= 0 ? argv[baseAt + 1] ?? "" : "";
  if (!base || base.startsWith("--")) {
    console.error("ciChangedBoundaryTests: usage: node scripts/ciChangedBoundaryTests.mjs --base <commit>");
    return 2;
  }
  let changed;
  try {
    run(["cat-file", "-e", `${base}^{commit}`]);
    changed = run(["diff", "--name-only", "--no-renames", base]).split("\n").map(line => line.trim()).filter(Boolean);
  } catch (error) {
    const detail = error instanceof Error ? error.message.split("\n")[0] : String(error);
    console.error(`ciChangedBoundaryTests: cannot compare with base ${base}: ${detail}`);
    return 1;
  }
  const audits = boundaryAuditsFor({ changed });
  if (audits.length) write(`${audits.join("\n")}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
