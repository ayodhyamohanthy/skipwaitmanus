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
 * On a GitHub merge_group job (PROCESS-merge-group-queue-checks, D-1266) the checkout is the group ref:
 * merge_group.base_sha is the main snapshot the group was built on and head_sha is main merged with every
 * entry in the group. There is no single branch to compare with main, so the check runs once per entry:
 * the entry heads come from the merge commits in base_sha..head_sha, and each entry is held to the same
 * rule against base_sha that a pull request is held to against its merge base's snapshot.
 *
 * Usage: node scripts/sharedFileDrift.mjs   (needs origin/main fetched; exits 1 on drift)
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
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

const SHA = /^[0-9a-f]{40}$/;

function readEventPayload(path) {
  if (!path) throw new Error("GITHUB_EVENT_PATH is not set");
  return JSON.parse(readFileSync(path, "utf8"));
}

/**
 * The merge group this job validates, or null on every other event. merge_group.base_sha is the main
 * snapshot the queue built the group on; merge_group.head_sha is that snapshot merged with the group's
 * entries. A merge_group payload with no readable SHAs throws rather than letting the check pass.
 */
export function mergeGroupOf(env = process.env, readPayload = readEventPayload) {
  if (env.GITHUB_EVENT_NAME !== "merge_group") return null;
  const group = readPayload(env.GITHUB_EVENT_PATH)?.merge_group;
  if (!SHA.test(group?.base_sha ?? "") || !SHA.test(group?.head_sha ?? "")) {
    throw new Error("merge_group payload carries no base_sha/head_sha");
  }
  return { baseSha: group.base_sha, headSha: group.head_sha };
}

function ancestorOf(ancestor, descendant, run = git) {
  try {
    run(["merge-base", "--is-ancestor", ancestor, descendant]);
    return true;
  } catch {
    return false;
  }
}

/**
 * The entry heads a merge group combined, newest first. GitHub builds the queue ref by merging each
 * queued entry into the previous group state, so each merge commit on the first-parent chain carries
 * the entry it merged as a non-first parent (an octopus merge carries several). A group of one entry
 * that needed no merge commit is its own head.
 */
export function mergeGroupEntryHeads(base, head, run = git) {
  const chain = run(["rev-list", "--first-parent", `${base}..${head}`]).split("\n").filter(Boolean);
  const heads = [];
  for (const commit of chain) {
    const parents = run(["rev-list", "--parents", "-n", "1", commit]).trim().split(/\s+/).slice(2);
    for (const parent of parents) {
      if (!ancestorOf(parent, base, run)) heads.push(parent);
    }
  }
  return [...new Set(heads.length ? heads : [head])];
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
  let group;
  try {
    group = mergeGroupOf();
  } catch (error) {
    console.error(`shared-file-drift: could not read the merge group payload (${error instanceof Error ? error.message : String(error)})`);
    return 1;
  }
  let problems;
  let entryCount = 0;
  if (group) {
    try {
      const heads = mergeGroupEntryHeads(group.baseSha, group.headSha);
      entryCount = heads.length;
      problems = heads.flatMap(head => checkSharedFiles({ base: group.baseSha, head, prHead: head }).map(problem => ({ ...problem, entry: head })));
    } catch (error) {
      console.error(`shared-file-drift: could not compare the merge group with base ${group.baseSha.slice(0, 8)} (${error instanceof Error ? error.message : String(error)}) — run git fetch with full history`);
      return 1;
    }
  } else {
    const base = resolveBase();
    try {
      problems = checkSharedFiles({ base, head: resolveHead() });
    } catch (error) {
      const label = base === "origin/main" ? "origin/main" : "HEAD^1";
      console.error(`shared-file-drift: could not compare with ${label} (${error instanceof Error ? error.message : String(error)}) — run git fetch origin main first`);
      return 1;
    }
  }
  if (!problems.length) {
    const subject = entryCount === 1 ? "1 entry touches still carries" : `${entryCount} entries touch still carry`;
    console.log(group
      ? `shared-file-drift: every shared doc file the merge group's ${subject} main's lines`
      : "shared-file-drift: every shared doc file this branch touches still carries main's lines");
    return 0;
  }
  for (const { file, lost, entry } of problems) {
    const total = lost.reduce((sum, item) => sum + item.missing, 0);
    console.error(`shared-file-drift: ${file} would lose ${total} line(s) main carries, e.g. ${JSON.stringify(lost[0].line.slice(0, 120))}${entry ? ` (merge-group entry ${entry.slice(0, 8)})` : ""}`);
  }
  console.error("shared-file-drift: this is the stale-copy revert that merges clean and deletes other lanes' rows. Take main's copy of the file wholesale and re-add only your own lines.");
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runSharedFileDrift();
}
