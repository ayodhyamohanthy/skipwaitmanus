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
 * The rule: for each shared file a pull request touches, every line in main's copy must still be present in
 * the head's copy. Appending passes. Reverting main's newer lines fails, and the failure names the file and
 * how many lines would be lost.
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

export function checkSharedFiles({ base = "origin/main", head = "HEAD", files = SHARED_FILES, read = show } = {}) {
  const mergeBase = git(["merge-base", base, head]).trim();
  const problems = [];
  for (const file of files) {
    const mainText = read(base, file);
    const headText = read(head, file);
    if (mainText === null || headText === null) continue;
    if (mainText === headText) continue;
    const atBase = read(mergeBase, file);
    if (atBase === headText) continue; // the branch did not touch this file
    const lost = lostLines(mainText, headText);
    if (lost.length) problems.push({ file, lost });
  }
  return problems;
}

export function runSharedFileDrift() {
  let problems;
  try {
    problems = checkSharedFiles();
  } catch (error) {
    console.error(`shared-file-drift: could not compare with origin/main (${error instanceof Error ? error.message : String(error)}) — run git fetch origin main first`);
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
