// Shared real-CLI fixtures for the picker's single-flight lock (PICKER-single-flight, PICKER-common-dir-lock).
// A throwaway clone with a bare origin, a mocked GitHub that can hold a run inside its reads (`delayMs`)
// so two runs provably overlap, and helpers for linked worktrees, symlinks and independent clones.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { writeSplit } from "./splitAssignments.mjs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const CLI = fileURLToPath(new URL("./next-task.mjs", import.meta.url));
const dirs: string[] = [];
export const cleanupFixtures = () => dirs.splice(0).forEach(dir => rmSync(dir, { recursive: true, force: true }));

export interface FixtureOptions { delayMs?: number; throwOnCi?: boolean; tasks?: number }

export function fixture({ delayMs = 0, throwOnCi = false, tasks = 1 }: FixtureOptions = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "single-flight-"));
  dirs.push(dir);
  const work = path.join(dir, "work"), remote = path.join(dir, "origin.git"), mock = path.join(dir, "mock.mjs");
  const fetchLog = path.join(dir, "fetch.log");
  mkdirSync(path.join(work, "docs/plans"), { recursive: true });
  const gitIn = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const git = (...args: string[]) => gitIn(work, ...args);
  execFileSync("git", ["init", "--bare", remote], { stdio: "pipe" });
  git("init", "-b", "main");
  git("config", "user.name", "Fixture");
  git("config", "user.email", "fixture@example.test");
  git("remote", "add", "origin", remote);
  writeFileSync(path.join(work, "docs/plans/test.md"), "# Fixture\n");
  // `tasks` lets a test start several sessions at once: each row gets its own lane and branch, so a session that
  // loses the claim race for one row has another eligible row to take.
  const ids = Array.from({ length: Math.max(1, tasks) }, (_, i) => String.fromCharCode(65 + i));
  writeSplit({
    version: 1, repo: "o/r",
    tasks: ids.map(id => ({ id, title: `Fixture task ${id}`, row: id, packet: "docs/plans/test.md", tier: 2, lane: id.toLowerCase(),
      branch: `agent/queue/${id.toLowerCase()}`, status: "todo", dependsOn: [], syncedTo: "D-001" })),
  }, path.join(work, "docs/plans/rows"));
  writeFileSync(path.join(work, "docs/DECISIONS.md"), ["# Decisions", "| ID | Date | Decision | Evidence | Notes | Status |",
    "|---|---|---|---|---|---|", "| D-001 | 2026-11-20 | Fixture | e | Affects tasks: none. | adopted |", ""].join("\n"));
  git("add", "docs"); git("commit", "-m", "fixture"); git("push", "-u", "origin", "main");
  writeFileSync(mock, `
import { appendFileSync } from "node:fs";
const response = body => ({ ok: true, status: 200, json: async () => body });
const sleep = ms => new Promise(r => setTimeout(r, ms));
globalThis.fetch = async input => {
  const url = String(input);
  appendFileSync(${JSON.stringify(fetchLog)}, url + "\\n");
  if (${throwOnCi} && url.includes('/actions/workflows/ci.yml/runs')) throw new Error('fixture: GitHub read failed');
  // Hold the run inside its GitHub reads so two runs provably overlap.
  if (${delayMs} > 0 && url.includes('/actions/workflows/ci.yml/runs')) await sleep(${delayMs});
  if (url.includes('/actions/workflows/ci.yml/runs')) return response({ workflow_runs: [
    { status: 'completed', conclusion: 'success', head_sha: '${git("rev-parse", "HEAD")}', head_branch: 'main', updated_at: '2026-11-24T00:00:00Z', html_url: 'https://example.test/ci' },
  ] });
  // GitHub answers a list here, so the fixture must too: an object made the picker's own completeness guard fire
  // ("the first issue page is not a list") and put that line at the head of every captured run output.
  if (url.includes('/issues?')) return response([]);
  if (url.includes('/pulls?state=open')) return response([]);
  if (url.includes('/pulls?state=closed')) return response([]);
  return response({});
};
`);
  const lock = path.join(work, ".git/next-task-run.lock");
  const spawnArgs = ["--import", mock, CLI];
  const env = { ...process.env, GH_TOKEN: "fixture-not-real", NODE_USE_ENV_PROXY: "1", GIT_CEILING_DIRECTORIES: dir };
  const pickerAt = (cwd: string, args: string[]) => spawnSync(process.execPath, [...spawnArgs, ...args], { cwd, encoding: "utf8", env });
  const pickerAsyncAt = (cwd: string, args: string[]) => spawn(process.execPath, [...spawnArgs, ...args], { cwd, env });
  const picker = (args: string[]) => pickerAt(work, args);
  const pickerAsync = (args: string[]) => pickerAsyncAt(work, args);
  const writeLock = (body: unknown) => writeFileSync(lock, JSON.stringify(body));
  /** A linked worktree of this clone; its Git metadata lives in <common dir>/worktrees/<name>. */
  const worktree = (name: string) => {
    const at = path.join(dir, name);
    git("worktree", "add", "--detach", at, "HEAD");
    return { at, gitDir: path.join(work, ".git/worktrees", name), legacyLock: path.join(work, ".git/worktrees", name, "next-task-run.lock") };
  };
  /** An independent clone of the same origin: its own common directory and its own lock. */
  const clone = (name: string) => {
    const at = path.join(dir, name);
    execFileSync("git", ["clone", "-q", remote, at], { stdio: "pipe" });
    gitIn(at, "config", "user.name", "Fixture");
    gitIn(at, "config", "user.email", "fixture@example.test");
    return { at, lock: path.join(at, ".git/next-task-run.lock") };
  };
  const fetches = () => { try { return readFileSync(fetchLog, "utf8").split("\n").filter(Boolean); } catch { return []; } };
  const originRefs = () => execFileSync("git", ["--git-dir", remote, "for-each-ref", "--format=%(refname)"], { encoding: "utf8" });
  return { dir, work, lock, picker, pickerAsync, pickerAt, pickerAsyncAt, writeLock, git, worktree, clone, fetches, originRefs };
}

export const alivePid = () => process.pid;
export const deadPid = () => spawnSync(process.execPath, ["-e", "0"]).pid ?? 999_999;

/** Runs a picker to completion, with a hook called while it is still running. */
export function running(child: ReturnType<typeof spawn>, during?: () => void) {
  return new Promise<{ code: number | null; out: string }>(resolve => {
    let out = "";
    child.stdout?.on("data", (d: Buffer) => { out += d.toString(); });
    child.stderr?.on("data", (d: Buffer) => { out += d.toString(); });
    const timer = during ? setTimeout(during, 1500) : null;
    child.on("close", code => { if (timer) clearTimeout(timer); resolve({ code, out }); });
  });
}

/** Polls for the lock while a run is alive; resolves with its body, or null if it never appears. */
export async function lockDuringRun(file: string, isAlive: () => boolean, accept: (body: { pid?: number }) => boolean = () => true) {
  for (let i = 0; i < 200; i += 1) {
    try {
      const body = JSON.parse(readFileSync(file, "utf8"));
      if (accept(body)) return body;
    } catch { /* not written yet */ }
    if (!isAlive()) break;
    await new Promise(r => setTimeout(r, 100));
  }
  return null;
}
