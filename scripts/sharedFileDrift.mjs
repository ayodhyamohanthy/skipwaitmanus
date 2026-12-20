#!/usr/bin/env node
/**
 * A pull request may add to a shared doc file; it may not silently take lines away from main.
 *
 * Incident, 20 Dec 2026: to escape a merge-conflict loop, three pull requests dropped
 * docs/DECISIONS.md and docs/plans/assignments.json from their diffs by copying main's copy over their own.
 * Main then moved, and each branch was left holding an older copy of a file every lane appends to. Git
 * reported ZERO conflicts on those branches, because the branch's copy differed from the merge base - and a
 * clean merge would have taken the older copy and reverted every row other lanes had added since. That is
 * silent data loss that looks like a clean merge, so it gets a check rather than good luck.
 *
 * The rule: for each shared file a branch touches, every line the file had at the branch's MERGE BASE with
 * main must still be present in the head's copy. Appending passes. Dropping a line the file already had when
 * the branch started fails, and the failure names the file and how many lines would be lost.
 *
 * The merge base, not main's tip, is the comparison. A branch is only ever responsible for what existed when
 * it started: a line another lane adds to main while this branch's CI runs is not a line this branch dropped,
 * and comparing with the tip failed every pull request whose CI outlived a single merge (second incident,
 * 21 Dec 2026: rows added by #4016 and #4017 failed #4005 and #4021 on a diff that reverted nothing). Git's
 * own three-way merge keeps the tip's newer lines; the check guards the branch's own side, which is the only
 * place a clean merge can delete a line.
 *
 * On a GitHub pull_request job the checked-out ref is the pull-request merge ref
 * (refs/remotes/pull/<n>/merge): a merge commit whose first parent is the main snapshot GitHub merged the
 * PR head into, so HEAD^1 is that snapshot and merge-base(HEAD^1, HEAD) is HEAD^1 itself. Local, push and
 * workflow_dispatch runs resolve the base from origin/main and take its merge base with HEAD.
 *
 * Usage: node scripts/sharedFileDrift.mjs   (needs origin/main fetched; exits 1 on drift)
 */
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const SHARED_FILES = ["docs/DECISIONS.md", "docs/plans/assignments.json"];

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

/** Lines of `main` that `head` no longer carries, as [{line, missing}]. */
export function lostLines(mainText, headText) {
  const head = counts(headText.split("\n"));
  const lost = [];
  for (const [line, count] of counts(mainText.split("\n"))) {
    const kept = head.get(line) ?? 0;
    if (kept < count) lost.push({ line, missing: count - kept });
  }
  return lost;
}

/**
 * Which main revision the check compares against. On a pull-request merge ref (GITHUB_REF set by GitHub to
 * refs/pull/<n>/merge, checked out as refs/remotes/pull/<n>/merge) HEAD is the merge of the main snapshot
 * GitHub merged into (first parent) and the PR head (second parent); compare against that snapshot, HEAD^1.
 * Any other run (local, push, workflow_dispatch) or an unreadable HEAD^1 keeps origin/main.
 */
export function resolveBase(env = process.env, run = git) {
  if (!/^refs\/pull\/\d+\/merge$/.test(env.GITHUB_REF ?? "")) return "origin/main";
  try {
    const parent = run(["rev-parse", "--verify", "--quiet", "HEAD^1"]).trim();
    return parent || "origin/main";
  } catch {
    return "origin/main";
  }
}

export function checkSharedFiles({ base = "origin/main", head = "HEAD", files = SHARED_FILES, read = show } = {}) {
  const mergeBase = git(["merge-base", base, head]).trim();
  const problems = [];
  for (const file of files) {
    const atBase = read(mergeBase, file);
    const headText = read(head, file);
    if (atBase === null || headText === null) continue;
    if (atBase === headText) continue; // the branch did not touch this file
    const lost = lostLines(atBase, headText);
    if (lost.length) problems.push({ file, lost });
  }
  return problems;
}

export function runSharedFileDrift() {
  const base = resolveBase();
  let problems;
  try {
    problems = checkSharedFiles({ base });
  } catch (error) {
    const label = base === "origin/main" ? "origin/main" : "HEAD^1";
    console.error(`shared-file-drift: could not compare with ${label} (${error instanceof Error ? error.message : String(error)}) — run git fetch origin main first`);
    return 1;
  }
  if (!problems.length) {
    console.log("shared-file-drift: every shared doc file this branch touches still carries the lines it had at its merge base");
    return 0;
  }
  for (const { file, lost } of problems) {
    const total = lost.reduce((sum, item) => sum + item.missing, 0);
    console.error(`shared-file-drift: ${file} would lose ${total} line(s) it had at its merge base, e.g. ${JSON.stringify(lost[0].line.slice(0, 120))}`);
  }
  console.error("shared-file-drift: this is the stale-copy revert that merges clean and deletes other lanes' rows. Take main's copy of the file wholesale and re-add only your own lines.");
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runSharedFileDrift();
}
