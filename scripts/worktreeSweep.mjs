#!/usr/bin/env node
/**
 * OPS-worktree-sweep (owner, 1 Jan 2027): a checkout nobody removes is a checkout
 * nobody can afford, and the machine pays for it whether or not anyone remembers.
 *
 * A full checkout of this repository costs 5 to 8 GB once node_modules, .next and
 * .turbo are in it. Agents create one per task and, until this existed, nothing ever
 * reclaimed them: ninety of them had accumulated on the owner's Mac, months old, most
 * of them detached at a commit that had been in main for weeks.
 *
 * The rule that fixes it at the source lives in AGENTS.md: a task removes its own
 * worktree when it finishes. This script is the half that does not depend on anyone
 * remembering. It removes a worktree only when all of the following hold, because
 * each one of the failures it could cause is worse than the disk it saves:
 *
 *   - it is not the repository's own checkout, and not the one this process runs in;
 *   - it is not locked (someone is using it on purpose);
 *   - its directory still exists (a missing one is `git worktree prune`'s job);
 *   - its working tree is clean: no modified, staged or untracked files;
 *   - its HEAD is already an ancestor of origin/main, so no commit exists only here.
 *
 * Anything else is kept and named with the reason. Nothing here is forced: `git
 * worktree remove` refuses a dirty tree, and a refusal is reported rather than
 * overridden.
 *
 *   node scripts/worktreeSweep.mjs            report what it would remove, change nothing
 *   node scripts/worktreeSweep.mjs --apply    remove the worktrees it reported
 *   node scripts/worktreeSweep.mjs --check    exit 1 if any worktree is removable (a lane's last step)
 *
 * Flags: --no-fetch  do not refresh origin/main first (offline, or a caller that just fetched)
 *        --github    also treat a head commit that belongs to a MERGED pull request as represented
 * --require-token refuse to run when --github has no token (the default is to say so and judge on ancestry)
 *        --max-github N  cap those lookups (default 200)
 *
 * OPS-worktree-sweep-github (owner, 1 Jan 2027): the ancestor check alone keeps most of what the
 * owner is complaining about, because the normal case here is a worktree parked on a pull request's
 * head and merged with squash - which writes a different commit to main, so the old head is never an
 * ancestor. --github asks GitHub whether that head belongs to a merged pull request
 * (`commits/:sha/pulls`, `merged_at` not null) and counts it as represented. Every conservative
 * condition still applies: dirty, locked, missing, unmerged and in-use are all kept. The lookups cost
 * one call per rejected candidate, so the count is capped and the token comes from the environment.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";

const USAGE = `Usage:
  node scripts/worktreeSweep.mjs            dry run: report removable worktrees
  node scripts/worktreeSweep.mjs --apply    remove them
  node scripts/worktreeSweep.mjs --check    exit 1 if any worktree is removable
  --no-fetch                                skip refreshing origin/main first
  --github                                  count a merged pull request's head as represented
 --require-token refuse to run when --github has no token
  --max-github N                            cap those lookups (default 200)`;

/** `git worktree list --porcelain`, as records. Blank-line separated blocks of `key value` lines. */
export function parseWorktrees(porcelain) {
  const entries = [];
  let current;
  for (const line of porcelain.split("\n")) {
    if (line.trim() === "") { if (current) { entries.push(current); current = undefined; } continue; }
    const space = line.indexOf(" ");
    const key = space === -1 ? line : line.slice(0, space);
    const value = space === -1 ? "" : line.slice(space + 1);
    if (key === "worktree") { if (current) entries.push(current); current = { path: value, head: null, branch: null, locked: false, prunable: false }; continue; }
    if (!current) continue;
    if (key === "HEAD") current.head = value;
    else if (key === "branch") current.branch = value;
    else if (key === "detached") current.branch = null;
    else if (key === "locked") current.locked = true;
    else if (key === "prunable") current.prunable = true;
  }
  if (current) entries.push(current);
  return entries;
}

/**
 * The decision, separated from the git calls so it can be pinned without a filesystem.
 * `entries` carry what the caller measured: { path, head, locked, missing, isMain,
 * isCurrent, dirty, inMain, mergedPr }. `mergedPr` is a pull request number when the head
 * belongs to a merged one, and null otherwise. Each comes back with `action` and, when kept,
 * `reason`.
 */
export function decideWorktrees(entries) {
  return entries.map(entry => {
    const keep = reason => ({ ...entry, action: "keep", reason });
    if (entry.isMain) return keep("the repository's own checkout");
    if (entry.isCurrent) return keep("this process is running in it");
    if (entry.locked) return keep("locked");
    if (entry.missing) return keep("directory is gone; git worktree prune clears the record");
    if (!entry.head) return keep("no HEAD");
    if (entry.dirty) return keep("uncommitted changes");
    if (!entry.inMain && !entry.mergedPr) return keep("commits not in main");
    if (entry.mergedPr) return { ...entry, action: "remove", reason: `HEAD ${entry.head.slice(0, 9)} is a merged pull request (#${entry.mergedPr}) and the tree is clean` };
    return { ...entry, action: "remove", reason: `HEAD ${entry.head.slice(0, 9)} is in main and the tree is clean` };
  });
}

const git = (args, options = {}) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options }).trim();

/**
 * The token for the merged-pull-request lookups: GITHUB_TOKEN, then GH_TOKEN, then the `gh` login this machine already
 * has, so a laptop with a working gh needs nothing exported. Null means the lookups cannot run.
 *
 * WORKTREE-SWEEP-TOKEN (owner, 2 Jan 2027): --github used to exit 2 without a token. That is right for a person who
 * asked for the check deliberately and wrong as a lane's last step, where one machine's missing token becomes a red
 * for everyone; --require-token keeps the hard refusal for whoever wants it, and the default says so once and judges
 * on ancestry alone.
 */
export function githubToken({ env = process.env, runGh = ghTokenFromCli } = {}) {
 const fromEnv = env.GITHUB_TOKEN || env.GH_TOKEN;
 if (fromEnv) return { token: fromEnv, source: "GITHUB_TOKEN/GH_TOKEN" };
 const fromGh = runGh();
 return fromGh ? { token: fromGh, source: "gh auth token" } : null;
}

/** `gh auth token`, or null when gh is missing or logged out. Never throws: this also runs inside a pick. */
function ghTokenFromCli() {
 try {
 const out = execFileSync("gh", ["auth", "token"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5_000 }).trim();
 return out || null;
 } catch { return null; }
}

function sizeMb(path) {
  try {
    return Math.round(Number(execFileSync("du", ["-sk", path], { encoding: "utf8" }).split("\t")[0]) / 1024);
  } catch {
    return undefined;
  }
}

/** `git@github.com:owner/repo.git` and `https://github.com/owner/repo.git` both become owner/repo. */
export function parseRepoSlug(remoteUrl) {
  const match = /github\.com[:/]+([^/]+)\/([^/]+?)(?:\.git)?$/.exec(remoteUrl.trim());
  return match ? { owner: match[1], repo: match[2] } : null;
}

/**
 * The number of a MERGED pull request whose head is this commit, or null. A squash merge writes a
 * different commit to main, so this is the only local signal that a pull request's work landed.
 * A closed-but-unmerged pull request answers null: its commits exist only there.
 */
export async function mergedPullRequestFor(sha, slug, token, fetchImpl = fetch) {
  const response = await fetchImpl(`https://api.github.com/repos/${slug.owner}/${slug.repo}/commits/${sha}/pulls`, {
    headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "worktree-sweep" },
  });
  if (!response.ok) throw new Error(`commits/${sha.slice(0, 9)}/pulls answered ${response.status}`);
  const pulls = await response.json();
  const merged = Array.isArray(pulls) ? pulls.find(pull => pull && pull.merged_at) : undefined;
  return merged ? merged.number : null;
}

async function main(argv) {
  const apply = argv.includes("--apply");
  const check = argv.includes("--check");
  const github = argv.includes("--github");
 if (argv.includes("--require-token") && !github) { console.error("--require-token only means something with --github."); return 2; }
  const maxIndex = argv.indexOf("--max-github");
  const maxGithub = maxIndex === -1 ? 200 : Number(argv[maxIndex + 1]);
  if (argv.includes("--help") || argv.includes("-h")) { console.log(USAGE); return 0; }
  if (maxIndex !== -1 && !Number.isInteger(maxGithub)) { console.error("--max-github wants a whole number.\n" + USAGE); return 2; }
  if (apply && check) { console.error("--apply and --check ask different questions; pick one.\n" + USAGE); return 2; }

  const root = git(["rev-parse", "--show-toplevel"]);
  if (!argv.includes("--no-fetch")) {
    try { git(["fetch", "--no-tags", "origin", "main"], { cwd: root, stdio: ["ignore", "ignore", "pipe"] }); }
    catch (error) { console.error(`worktree-sweep: could not refresh origin/main (${error instanceof Error ? error.message.split("\n")[0] : String(error)}); deciding against the ref that is here.`); }
  }

  // `git worktree list` puts the repository's own checkout first, always; everything after it
  // is a linked worktree. `root` is only where this process happens to run, which may itself be
  // a linked worktree.
  const entries = parseWorktrees(git(["worktree", "list", "--porcelain"], { cwd: root })).map((entry, index) => {
    const isMain = index === 0;
    const missing = !existsSync(entry.path);
    const isCurrent = !missing && entry.path === root;
    let dirty = false;
    let inMain = false;
    if (!isMain && !missing && !isCurrent) {
      dirty = git(["status", "--porcelain"], { cwd: entry.path }) !== "";
      if (!dirty) {
        try { git(["merge-base", "--is-ancestor", entry.head, "origin/main"], { cwd: entry.path }); inMain = true; }
        catch { inMain = false; }
      }
    }
    return { ...entry, isMain, missing, isCurrent, dirty, inMain, mergedPr: null };
  });

  if (github) {
 const token = githubToken()?.token ?? null;
 if (!token) {
 if (argv.includes("--require-token")) { console.error("--github --require-token needs GITHUB_TOKEN, GH_TOKEN or a gh login; without it the lookups would silently find nothing."); return 2; }
 console.error("worktree-sweep: --github without GITHUB_TOKEN, GH_TOKEN or a gh login; judging on ancestry only, so a worktree parked on a squash-merged pull request is kept.");
 }
 if (token) {
    let remote = "";
    try { remote = git(["remote", "get-url", "origin"], { cwd: root }); } catch { remote = ""; }
    const slug = parseRepoSlug(remote);
    if (!slug) { console.error(`--github cannot tell which repository ${remote || "(no origin remote)"} is.`); return 2; }
    const candidates = entries.filter(entry => !entry.isMain && !entry.isCurrent && !entry.missing && !entry.locked && entry.head && !entry.dirty && !entry.inMain);
    if (candidates.length > maxGithub) console.error(`--github: ${candidates.length} candidates, looking at the first ${maxGithub}; raise --max-github to see the rest.`);
    for (const entry of candidates.slice(0, maxGithub)) {
      try { entry.mergedPr = await mergedPullRequestFor(entry.head, slug, token); }
      catch (error) { entry.mergedPr = null; console.error(`--github: ${entry.path}: ${error instanceof Error ? error.message : String(error)}`); }
    }
  }
 }

  const decided = decideWorktrees(entries);
  const removable = decided.filter(entry => entry.action === "remove");
  for (const entry of decided) {
    if (entry.action === "remove") console.log(`remove  ${entry.path}  (${entry.reason})`);
    else console.log(`keep    ${entry.path}  (${entry.reason})`);
  }

  if (check) {
    console.log(`\n${removable.length} removable worktree${removable.length === 1 ? "" : "s"}; ${decided.length - removable.length} kept.`);
    return removable.length === 0 ? 0 : 1;
  }

  if (!apply) {
    console.log(`\nDry run: ${removable.length} of ${decided.length} worktrees would be removed. Run with --apply to remove them.`);
    return 0;
  }

  let removed = 0;
  let failed = 0;
  let reclaimed = 0;
  for (const entry of removable) {
    const mb = sizeMb(entry.path);
    try {
      // Never --force: a tree that turned dirty between the check and now is a refusal to report, not to override.
      git(["worktree", "remove", entry.path], { cwd: root });
      removed += 1;
      if (mb !== undefined) reclaimed += mb;
      console.log(`removed ${entry.path}${mb === undefined ? "" : `  (${mb} MB)`}`);
    } catch (error) {
      failed += 1;
      console.log(`failed  ${entry.path}: ${error instanceof Error ? error.message.split("\n").filter(Boolean).pop() ?? "" : String(error)}`);
    }
  }
  try { git(["worktree", "prune"], { cwd: root }); } catch { /* a prune that cannot run changes nothing about the removals above */ }
  console.log(`\nremoved ${removed}, failed ${failed}, reclaimed ${(reclaimed / 1024).toFixed(1)} GB of ${decided.length} worktrees.`);
  return failed === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).then(code => process.exit(code), error => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });
}
