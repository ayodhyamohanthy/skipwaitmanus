// @vitest-environment node
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import * as picker from "./next-task.mjs";
import { localSyncIssues } from "./nextTaskCore.mjs";

function fixture() {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "local-state-cost-")));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  git("init", "-b", "main"); git("config", "user.name", "Fixture"); git("config", "user.email", "fixture@example.test");
  writeFileSync(path.join(dir, "tracked"), "original");
  git("add", "tracked"); git("commit", "-m", "base");
  const base = git("rev-parse", "HEAD");
  git("update-ref", "refs/remotes/origin/main", base);
  const commit = (message: string, file = "local") => {
    writeFileSync(path.join(dir, file), message);
    git("add", file); git("commit", "-m", message);
    return git("rev-parse", "HEAD");
  };
  commit("shared local work"); git("branch", "shared");
  commit("main only");
  git("checkout", "-b", "side", "shared"); commit("side only", "side-work");
  git("checkout", "main"); git("merge", "--no-ff", "side", "-m", "merge side");
  git("branch", "published", "shared");
  git("update-ref", "refs/remotes/origin/published", git("rev-parse", "published"));
  git("branch", "merged", base);
  const branches = () => git("for-each-ref", "--format=%(refname:strip=2)%09%(objectname)", "refs/heads")
    .split("\n").map(row => { const [branch, sha] = row.split("\t"); return { branch, sha }; });
  const read = (...args: string[]): string | null => { try { return git(...args); } catch { return null; } };
  const expected = () => new Map(branches().map(({ branch }) => [branch, Number(git("rev-list", "--count", branch, "--not", "--remotes=origin"))]));
  return { dir, git, commit, branches, read, expected };
}
function check(test: (f: ReturnType<typeof fixture>) => void) {
  const f = fixture();
  try { test(f); } finally { rmSync(f.dir, { recursive: true, force: true }); }
}

describe("batched local unpublished-commit counts", () => {
  it("matches per-branch Git counts for shared, merged and published history in one read", () => check(f => {
    const read = vi.fn(f.read);
    expect(picker.localUnpushedCounts(f.branches(), read)).toEqual(f.expected());
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0].slice(0, 2)).toEqual(["rev-list", "--parents"]);
    expect(read.mock.calls[0].slice(-2)).toEqual(["--not", "--remotes=origin"]);
    expect([...f.expected().values()]).toContain(0);
    expect(f.expected().get("main")).toBe(3);
  }), 60_000);

  it("bounds each graph read and reuses a tip shared by many local branch names", () => check(f => {
    const sha = f.git("rev-parse", "main");
    const branches = Array.from({ length: 405 }, (_, index) => ({ branch: `local-${index}`, sha }));
    const read = vi.fn(f.read);
    const counts = picker.localUnpushedCounts(branches, read);
    expect(counts.size).toBe(405);
    expect([...counts.values()]).toEqual(Array(405).fill(3));
    expect(read).toHaveBeenCalledTimes(1);
  }), 60_000);

  it.each([null, "not a graph", "a".repeat(40) + " malformed", `${"a".repeat(40)}\n${"a".repeat(40)}`])(
    "falls back to original per-branch counts for unreadable or malformed graph %j", graph => check(f => {
      const read = vi.fn((...args: string[]): string | null => args[1] === "--parents" ? graph : f.read(...args));
      expect(picker.localUnpushedCounts(f.branches(), read)).toEqual(f.expected());
      expect(read.mock.calls.filter(args => args[1] === "--count")).toHaveLength(f.branches().length);
    }), 60_000,
  );

  it("rereads local commits and newly published remote refs on every scan", () => check(f => {
    const before = picker.localUnpushedCounts(f.branches(), f.read);
    f.commit("new local commit");
    expect(picker.localUnpushedCounts(f.branches(), f.read)).toEqual(f.expected());
    expect(picker.localUnpushedCounts(f.branches(), f.read).get("main")).toBe((before.get("main") ?? 0) + 1);
    f.git("update-ref", "refs/remotes/origin/main", f.git("rev-parse", "main"));
    expect([...picker.localUnpushedCounts(f.branches(), f.read).values()]).toEqual(Array(f.branches().length).fill(0));
  }), 60_000);

  it("caps graph arguments at 200 distinct tips per batch", () => {
    const branches = Array.from({ length: 405 }, (_, index) => ({ branch: `b-${index}`, sha: (index + 1).toString(16).padStart(40, "0") }));
    const read = vi.fn((..._args: string[]): string | null => "");
    expect([...picker.localUnpushedCounts(branches, read).values()]).toEqual(Array(405).fill(0));
    expect(read).toHaveBeenCalledTimes(3);
    expect(read.mock.calls.map(args => args.length - 4)).toEqual([200, 200, 5]);
  });

  it("reports a commit made after the graph read and keeps checking dirty worktrees", () => check(f => {
    let moved = false;
    const read = vi.fn((...args: string[]): string | null => {
      const result = f.read(...args);
      if (args[0] === "rev-list" && args[1] === "--parents" && !moved) {
        moved = true;
        f.commit("committed during scan");
        writeFileSync(path.join(f.dir, "untracked"), "dirty");
      }
      return result;
    });
    const result = picker.localState(read);
    expect(result.local.find(row => row.branch === "main")).toMatchObject({
      ahead: f.expected().get("main"), dirty: true, path: f.dir, merged: false,
    });
    expect(read.mock.calls.filter(args => args[0] === "rev-list" && args[1] === "--count" && args[2] === "main")).toHaveLength(1);
    expect(read.mock.calls.filter(args => args[0] === "-C")).toEqual([["-C", f.dir, "status", "--porcelain"]]);
  }), 60_000);

  it("retains the old zero result when both graph and fallback are unreadable", () => {
    const read = vi.fn((..._args: string[]): string | null => null);
    expect(picker.localUnpushedCounts([{ branch: "gone", sha: "a".repeat(40) }], read)).toEqual(new Map([["gone", 0]]));
    expect(read.mock.calls).toEqual([
      ["rev-list", "--parents", "a".repeat(40), "--not", "--remotes=origin"],
      ["rev-list", "--count", "gone", "--not", "--remotes=origin"],
    ]);
  });

  it("does no Git work when no local branches exist", () => {
    const read = vi.fn((..._args: string[]): string | null => "");
    expect(picker.localUnpushedCounts([], read)).toEqual(new Map());
    expect(read).not.toHaveBeenCalled();
  });
});

// Independent oracle: the original per-branch reads, including the dirty-only
// rows that still produce a merged-branch note in localSyncIssues.
function perBranch(f: ReturnType<typeof fixture>, paths: Map<string, string>) {
  const local = [];
  for (const [branch, count] of f.expected()) {
    const dir = paths.get(branch);
    const dirty = Boolean(dir && f.git("-C", dir, "status", "--porcelain"));
    if (!dirty && !count) continue;
    const published = f.read("rev-parse", "--verify", "-q", "refs/remotes/origin/" + branch);
    local.push({
      branch, dirty, path: dir ?? f.dir, ahead: published || !count ? count : null,
      merged: f.read("merge-base", "--is-ancestor", branch, "refs/remotes/origin/main") !== null,
    });
  }
  return { local, mainBehind: Number(f.read("rev-list", "--count", "main..origin/main")) };
}

function linkedTrees(f: ReturnType<typeof fixture>) {
  mkdirSync(path.join(f.dir, ".git/info"), { recursive: true });
  writeFileSync(path.join(f.dir, ".git/info/exclude"), "/trees/\nignored\n");
  const paths = new Map([["main", f.dir]]);
  // A whitespace-only path must survive the Git reader's stdout trim.
  const changes = { merged: " ", staged: " ", edited: "tracked", clean: "ignored", side: "work" };
  for (const [branch, file] of Object.entries(changes)) {
    const dir = path.join(f.dir, "trees", branch);
    if (branch !== "merged" && branch !== "side") f.git("branch", branch, "merged");
    f.git("worktree", "add", dir, branch);
    paths.set(branch, dir);
    writeFileSync(path.join(dir, file), "change");
  }
  f.git("-C", paths.get("staged")!, "add", changes.staged);
  return paths;
}

describe("local state ref batches", () => {
  it("preserves rows and warnings with constant ref reads and status only on unmerged trees", () => check(f => {
    const paths = linkedTrees(f);
    const expected = perBranch(f, paths);
    const read = vi.fn(f.read);
    const actual = picker.localState(read);
    expect(actual).toEqual(expected);
    const context = { branches: new Map(), claimant: "Fixture" };
    expect(localSyncIssues({ ...actual, ...context })).toEqual(localSyncIssues({ ...expected, ...context }));
    const calls = read.mock.calls;
    expect(calls.filter(a => a[2] === "status").map(a => a[1])).toEqual([f.dir, paths.get("side")]);
    // Avoid walking untracked directories when a tracked change already proves dirtiness.
    expect(calls.filter(a => a[2] === "ls-files").map(a => a[1])).toEqual([paths.get("clean"), paths.get("merged")]);
    expect(calls.filter(a => a[0] === "for-each-ref")).toHaveLength(4);
    expect(calls.filter(a => a[0] === "for-each-ref" && a[1].includes("objectname"))).toHaveLength(2);
    expect(calls.filter(a => a[0] === "merge-base" || (a[0] === "rev-parse" && a[1] === "--verify" && a[3] !== "refs/heads/main"))).toEqual([]);
  }), 60_000);

  it.each([null, "bad ref"])("falls back to per-ref reads on %s batch output", failure => check(f => {
    const paths = linkedTrees(f);
    let batches = 0;
    const read = vi.fn((...args: string[]) =>
      args[0] === "for-each-ref" && ++batches > 1 ? failure : f.read(...args));
    expect(picker.localState(read)).toEqual(perBranch(f, paths));
    expect(batches).toBe(4);
    expect(read).toHaveBeenCalledWith("rev-parse", "--verify", "-q", "refs/heads/side");
    expect(read).toHaveBeenCalledWith("rev-parse", "--verify", "-q", "refs/remotes/origin/main");
    expect(read).toHaveBeenCalledWith("merge-base", "--is-ancestor", "side", "refs/remotes/origin/main");
  }), 60_000);

  it("does not assume any branch merged when origin/main is absent", () => check(f => {
    const paths = linkedTrees(f);
    f.git("update-ref", "-d", "refs/remotes/origin/main");
    const read = vi.fn(f.read);
    expect(picker.localState(read)).toEqual(perBranch(f, paths));
    expect(read.mock.calls.filter(a => a[2] === "status")).toHaveLength(paths.size);
  }), 60_000);

  it("rechecks a merged tip that advances during the scan", () => check(f => {
    const paths = linkedTrees(f);
    let moved = false;
    const read = vi.fn((...args: string[]) => {
      const result = f.read(...args);
      if (args.includes("--merged") && !moved) {
        moved = true;
        f.git("-C", paths.get("merged")!, "commit", "--allow-empty", "-m", "new work");
      }
      return result;
    });
    const actual = picker.localState(read);
    expect(moved).toBe(true);
    expect(actual).toEqual(perBranch(f, paths));
    expect(read).toHaveBeenCalledWith("rev-list", "--count", "merged", "--not", "--remotes=origin");
  }), 60_000);
});
