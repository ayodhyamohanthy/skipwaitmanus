#!/usr/bin/env node
/**
 * A pull request may add to a shared doc file, and edit its own lines; it may not silently take away
 * lines main added after its fork point.
 *
 * Incident, 20 Dec 2026: to escape a merge-conflict loop, three pull requests dropped
 * docs/DECISIONS.md and docs/plans/assignments.json from their diffs by copying main's copy over their own.
 * Main then moved, and each branch was left holding an older copy of a file every lane appends to. Git
 * reported ZERO conflicts on those branches, because the branch's copy differed from the merge base - and a
 * clean merge would have taken the older copy and reverted every row other lanes had added since. That is
 * silent data loss that looks like a clean merge, so it gets a check rather than good luck.
 *
 * PROCESS-assignments-per-row (D-1267): rows moved out of the shared assignments.json into one file per row
 * under docs/plans/rows/, so a row file cannot drift the way the shared table could; the shared-file list
 * now names only docs/DECISIONS.md.
 *
 * The rule: for each shared file a pull request touches, every line main added after the PR's fork point
 * must still be present in the PR head's copy. Appending passes. Lines that already existed at the fork
 * point - a row's own "status": "todo" -> "done", or its "owns" list - may be edited by the PR, so they
 * are not counted; reverting lines main added since the fork fails, and the failure names the file and
 * how many lines would be lost.
 *
 * On a GitHub pull_request job the checked-out ref is the pull-request merge ref
 * (refs/remotes/pull/<n>/merge): a merge commit whose first parent is the main snapshot GitHub merged the
 * PR head into, and whose second parent is the PR head. Main advancing after that merge ref was built is
 * not the pull request losing lines, so the comparison base is that first parent (HEAD^1), the PR's copy
 * is its second parent (HEAD^2), and the fork point is their merge base. Local, push and workflow_dispatch
 * runs compare origin/main with HEAD.
 *
 * Usage: node scripts/sharedFileDrift.mjs   (needs origin/main fetched; exits 1 on drift)
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const SHARED_FILES = ["docs/DECISIONS.md"];

const git = args => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });

function show(rev, file) {
  try {
    return git(["show", `${rev}:${file}`]);
  } catch {
    return null;
  }
}

function counts(lines) {
  const map = new Map();
  for (const line of lines) map.set(line, (map.get(line) ?? 0) + 1);
  return map;
}

/** Lines `main` added after `fork` that `head` no longer carries, as [{line, missing}]. */
export function lostLines(mainText, headText, forkText = "") {
  const head = counts(headText.split("\n"));
  const fork = counts(forkText.split("\n"));
  const lost = [];
  for (const [line, count] of counts(mainText.split("\n"))) {
    const added = count - (fork.get(line) ?? 0);
    if (added <= 0) continue;
    const missing = Math.min(count - (head.get(line) ?? 0), added);
    if (missing > 0) lost.push({ line, missing });
  }
  return lost;
}

const PULL_MERGE_REF = /^refs\/pull\/\d+\/merge$/;

/** The given parent rev of a pull-request merge ref's HEAD, or null off a pull request or when unreadable. */
function mergeParent(env, parent, run) {
  if (!PULL_MERGE_REF.test(env.GITHUB_REF ?? "")) return null;
  try {
    return run(["rev-parse", "--verify", "--quiet", parent]).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Which main revision the check compares against. On a pull-request merge ref (GITHUB_REF set by GitHub to
 * refs/pull/<n>/merge, checked out as refs/remotes/pull/<n>/merge) HEAD is the merge of the main snapshot
 * GitHub merged into (first parent) and the PR head (second parent); compare against that snapshot, HEAD^1.
 * Any other run (local, push, workflow_dispatch) or an unreadable HEAD^1 keeps origin/main.
 */
export function resolveBase(env = process.env, run = git) {
  return mergeParent(env, "HEAD^1", run) ?? "origin/main";
}

/**
 * Which revision the PR's own copy is read from. On a pull-request merge ref HEAD is the merged result,
 * which carries lines only main has; the PR's own copy is its second parent, HEAD^2. Any other run or an
 * unreadable HEAD^2 reads HEAD.
 */
export function resolveHead(env = process.env, run = git) {
  return mergeParent(env, "HEAD^2", run) ?? "HEAD";
}

/** The commit the PR head branched from: the merge base of the comparison base and the PR head. */
export function forkPoint(base, prHead) {
  return git(["merge-base", base, prHead]).trim();
}

export function checkSharedFiles({ base = "origin/main", head = "HEAD", prHead = head, files = SHARED_FILES, read = show } = {}) {
  const fork = forkPoint(base, prHead);
  const problems = [];
  for (const file of files) {
    const mainText = read(base, file);
    const headText = read(prHead, file);
    if (mainText === null || headText === null) continue;
    if (mainText === headText) continue;
    const atFork = read(fork, file);
    if (atFork === headText) continue; // the branch did not touch this file
    const lost = lostLines(mainText, headText, atFork ?? "");
    if (lost.length) problems.push({ file, lost });
  }
  return problems;
}

export function runSharedFileDrift() {
  const base = resolveBase();
  let problems;
  try {
    problems = checkSharedFiles({ base, head: resolveHead() });
  } catch (error) {
    const label = base === "origin/main" ? "origin/main" : "HEAD^1";
    console.error(`shared-file-drift: could not compare with ${label} (${error instanceof Error ? error.message : String(error)}) — run git fetch origin main first`);
    return 1;
  }
  if (!problems.length) {
    console.log("shared-file-drift: every shared doc file this branch touches still carries main's lines");
    return 0;
  }
  for (const { file, lost } of problems) {
    const total = lost.reduce((sum, item) => sum + item.missing, 0);
    console.error(`shared-file-drift: ${file} would lose ${total} line(s) main carries, e.g. ${JSON.stringify(lost[0].line.slice(0, 120))}`);
  }
  console.error("shared-file-drift: this is the stale-copy revert that merges clean and deletes other lanes' rows. Take main's copy of the file wholesale and re-add only your own lines.");
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runSharedFileDrift();
}
