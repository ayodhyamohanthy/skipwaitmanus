#!/usr/bin/env node
/**
 * Root-level scratch files are never part of this repo.
 *
 * Twice on 23 Dec 2026 a lane committed captured curl output into the repo root: dF, dG, dH, dO, dQ, dU.json
 * (deleted from main by #4964) and dV, dW, dX, dZ, e1.json (deleted from agent/queue/qa-device-cloud). The bodies were
 * GitHub 403 rate-limit responses. The habit behind it is a shell redirect to a short filename followed by `git add -A`.
 *
 * The rule, deliberately narrow so it does not cry wolf:
 *   - a tracked file at the repo root whose name is one or two characters, with or without an extension (dF, dW, e1);
 *   - a tracked .json at the repo root that is not one of the repo's own config files.
 * Nothing under a subdirectory is judged, and no other extension is judged.
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const ALLOWED_ROOT_JSON = new Set([
  ".model-catalog.json",
  "components.json",
  "opencode.json",
  "package.json",
  "skills-lock.json",
  "template.json",
  "tsconfig.json",
  "tsconfig.worker.json",
]);

/** Paths that are scratch output sitting in the repo root. Takes `git ls-files`-style paths. */
export function rootScratchOffenders(paths) {
  return paths.filter(path => {
    if (path.includes("/")) return false;
    const stem = path.replace(/\.[^.]+$/, "");
    if (/^[A-Za-z0-9]{1,2}$/.test(stem) && stem !== path) return true;
    if (/^[A-Za-z0-9]{1,2}$/.test(path)) return true;
    return path.endsWith(".json") && !ALLOWED_ROOT_JSON.has(path);
  });
}

/** Every path git tracks, as `git ls-files` reports them. */
export function trackedPaths(cwd = process.cwd()) {
  return execFileSync("git", ["ls-files", "-z"], { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
    .split("\0")
    .filter(Boolean);
}

export function assertNoRootScratch(cwd = process.cwd()) {
  const offenders = rootScratchOffenders(trackedPaths(cwd));
  if (offenders.length) {
    throw new Error(`scratch files in the repo root: ${offenders.join(", ")}. Write captures under /tmp or a gitignored path, and never \`git add -A\` after a capture.`);
  }
  return offenders;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assertNoRootScratch();
    console.log("root artifacts: none");
  } catch (error) {
    console.error(String(error.message ?? error));
    process.exit(1);
  }
}
