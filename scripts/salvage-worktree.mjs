#!/usr/bin/env node
/**
 * PICKER-speed-dec16 (D-520 (3), owner Dec 16 2026: "Fix all issues"): save another worktree's uncommitted changes
 * to origin without touching that worktree, so a session the picker handed the branch to can continue instead of
 * reporting the row blocked.
 *
 *   node scripts/salvage-worktree.mjs <worktree folder> --as "<session name>" [--dry-run]
 *
 * How: copy the worktree's index to a temporary file, `git add -A` into that copy (so .gitignore still applies and
 * the folder, its real index and its files stay byte-identical), reset excluded paths in the copy, write the tree and
 * commit it on top of the worktree's HEAD, then push that commit to `agent/salvage/<slug>-<UTC stamp>`. Unpushed
 * commits on the worktree's branch travel with it as its ancestors.
 *
 * Never saved (listed instead, they stay on disk): environment files, keys and certificates, images, video, archives,
 * HAR captures, files whose name says secret/credential/token, and any file over 1 MB. The repository is public.
 */
import { copyFileSync, existsSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const SALVAGE_PREFIX = "agent/salvage/";
export const MAX_SALVAGE_BYTES = 1024 * 1024;

const SECRET_NAME = /(^|\/)\.env($|\.)|(^|\/)\.npmrc$|(^|\/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$|\.(pem|key|p12|pfx|jks|keystore|crt|cer)$|(^|\/)[^/]*(secret|credential|token|password)[^/.]*(\.(json|txt|ya?ml|ini|cfg|conf|csv|env))?$/i;
const BINARY_CAPTURE = /\.(png|jpe?g|gif|webp|heic|bmp|tiff?|mp4|mov|webm|zip|tar|gz|tgz|7z|har)$/i;

/** Why a changed path is left on disk instead of saved, or null when it may be saved. `bytes` is null for a deletion. */
export function excludedReason(file, bytes) {
  if (SECRET_NAME.test(file)) return "may hold a secret";
  if (BINARY_CAPTURE.test(file)) return "image, video, archive or capture";
  if (Number.isFinite(bytes) && bytes > MAX_SALVAGE_BYTES) return "over 1 MB";
  return null;
}

/** The salvage ref for a branch at a time: agent/salvage/<branch slug>-<YYYYMMDDHHMMSS UTC>. */
export function salvageRefName(branch, now = new Date()) {
  const slug = String(branch || "detached").split("/").pop().toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "") || "detached";
  const stamp = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return `${SALVAGE_PREFIX}${slug}-${stamp}`;
}

/** Parses `git diff --cached --name-status -z` output into [{ status, file }]; renames are off, so one path each. */
export function parseNameStatus(raw) {
  const parts = String(raw).split("\0").filter(Boolean);
  const out = [];
  for (let i = 0; i + 1 < parts.length; i += 2) out.push({ status: parts[i][0], file: parts[i + 1] });
  return out;
}

function makeGit(cwd, extraEnv = {}) {
  return (args, { allowFail = false } = {}) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...extraEnv } });
    if (r.status !== 0 && !allowFail) throw new Error(`git ${args.join(" ")} failed: ${(r.stderr || r.stdout || "").trim().slice(0, 300)}`);
    return r.status === 0 ? r.stdout.replace(/\n$/, "") : null;
  };
}

/**
 * Saves the folder's uncommitted work. Returns { saved: false, reason } when there is nothing to save, else
 * { saved: true, ref, commit, files, skipped, pushed }. `cwd` is the clone the session runs in; the folder must be
 * a worktree of that same clone.
 */
export function salvage({ folder, as, cwd = process.cwd(), dryRun = false, now = new Date(), remote = "origin" }) {
  if (!folder) throw new Error("name the worktree folder to save");
  if (!as) throw new Error('name your session with --as "<session name>"');
  const target = realpathSync(path.resolve(cwd, folder));
  const here = makeGit(cwd);
  const there = makeGit(target);
  const common = dir => realpathSync(path.resolve(dir, makeGit(dir)(["rev-parse", "--git-common-dir"])));
  if (common(cwd) !== common(target)) throw new Error(`${target} is not a worktree of this clone`);
  if (realpathSync(there(["rev-parse", "--show-toplevel"])) !== target) throw new Error(`${target} is not the top of a worktree`);

  const head = there(["rev-parse", "--verify", "HEAD"]);
  const branch = there(["symbolic-ref", "-q", "--short", "HEAD"], { allowFail: true });
  const realIndex = path.resolve(target, there(["rev-parse", "--git-path", "index"]));
  const scratch = mkdtempSync(path.join(tmpdir(), "salvage-"));
  const tempIndex = path.join(scratch, "index");
  try {
    if (existsSync(realIndex)) copyFileSync(realIndex, tempIndex);
    const temp = makeGit(target, { GIT_INDEX_FILE: tempIndex });
    if (!existsSync(realIndex)) temp(["read-tree", head]);
    temp(["add", "-A", "--", "."]);
    const changed = parseNameStatus(temp(["diff", "--cached", "--no-renames", "--name-status", "-z", head]) ?? "");
    const files = [], skipped = [];
    for (const { status, file } of changed) {
      const full = path.join(target, file);
      const bytes = status === "D" || !existsSync(full) ? null : statSync(full).size;
      const why = excludedReason(file, bytes);
      if (why) { skipped.push({ file, why }); temp(["reset", "-q", head, "--", file]); }
      else files.push({ status, file });
    }
    const tree = temp(["write-tree"]);
    if (tree === there(["rev-parse", `${head}^{tree}`])) {
      return { saved: false, reason: skipped.length ? "only files that are never saved changed" : "no uncommitted changes", skipped, branch, head };
    }
    const ref = salvageRefName(branch, now);
    const message = `Salvage ${branch ?? "detached HEAD"}: uncommitted changes from ${target} saved by ${as} (D-520 (3))`;
    const commit = here(["commit-tree", tree, "-p", head, "-m", message]);
    if (!dryRun) here(["push", remote, `${commit}:refs/heads/${ref}`]);
    return { saved: true, ref, commit, files, skipped, branch, head, pushed: !dryRun };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const out = { folder: null, as: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--as") out.as = argv[++i] ?? null;
    else if (a === "--dry-run") out.dryRun = true;
    else if (!out.folder) out.folder = a;
    else throw new Error(`unexpected argument ${a}`);
  }
  return out;
}

function main(argv) {
  let result;
  try { result = salvage(parseArgs(argv)); }
  catch (error) { console.error(`salvage-worktree: ${error instanceof Error ? error.message : String(error)}`); return 1; }
  for (const s of result.skipped ?? []) console.log(`left on disk only: ${s.file} (${s.why})`);
  if (!result.saved) { console.log(`salvage-worktree: nothing saved (${result.reason}); the folder was not touched.`); return 0; }
  console.log(`salvage-worktree: ${result.files.length} file${result.files.length === 1 ? "" : "s"} saved in commit ${result.commit}${result.pushed ? ` on origin as ${result.ref}` : " (dry run: not pushed)"}; the folder was not touched.`);
  console.log(`Continue: git worktree add --detach <your folder> origin/${result.branch ?? "<branch>"}, then git merge --no-edit ${result.commit} if this work belongs to your task, and push with git push origin HEAD:${result.branch ?? "<branch>"}.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
