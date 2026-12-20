import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { lostLines, resolveBase } from "./sharedFileDrift.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/sharedFileDrift.mjs");
const directories: string[] = [];

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "shared-drift-"));
  directories.push(dir);
  const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  const write = (file: string, body: string) => {
    mkdirSync(join(dir, "docs/plans"), { recursive: true });
    writeFileSync(join(dir, file), body);
  };
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "-m", message);
  };
  return { dir, git, write, commit };
}

/** The environment of a local run: no GitHub pull-request ref, so the check compares with origin/main. */
function localEnv() {
  const env = { ...process.env };
  delete env.GITHUB_REF;
  return env;
}

/** The environment of a GitHub pull_request job, where actions/checkout checks out refs/pull/<n>/merge. */
function pullMergeEnv() {
  return { ...process.env, GITHUB_REF: "refs/pull/7/merge" };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("lostLines", () => {
  it("reports nothing when the head only adds lines", () => {
    expect(lostLines("a\nb\n", "a\nb\nc\n")).toEqual([]);
  });

  it("reports the lines main has and the head dropped", () => {
    expect(lostLines("a\nb\nc\n", "a\nb\n")).toEqual([{ line: "c", missing: 1 }]);
  });

  it("counts a repeated line, not just its presence", () => {
    expect(lostLines("x\nx\n", "x\n")).toEqual([{ line: "x", missing: 1 }]);
  });
});

describe("resolveBase", () => {
  it("uses origin/main without a pull-request merge ref", () => {
    expect(resolveBase({})).toBe("origin/main");
    expect(resolveBase({ GITHUB_REF: "refs/heads/main" })).toBe("origin/main");
  });

  it("uses the merge ref's first parent (HEAD^1) on a pull request", () => {
    const sha = "a".repeat(40);
    const fake = () => `${sha}\n`;
    expect(resolveBase({ GITHUB_REF: "refs/pull/12/merge" }, fake)).toBe(sha);
  });

  it("falls back to origin/main when HEAD^1 cannot be read", () => {
    const boom = () => {
      throw new Error("no parent");
    };
    expect(resolveBase({ GITHUB_REF: "refs/pull/12/merge" }, boom)).toBe("origin/main");
    expect(resolveBase({ GITHUB_REF: "refs/pull/12/merge" }, () => "")).toBe("origin/main");
  });
});

describe("the shared-file drift check", () => {
  it("passes a branch that appends to a shared file", () => {
    const { dir, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    commit("base");
    spawnSync("git", ["checkout", "-q", "-b", "work"], { cwd: dir });
    write("docs/DECISIONS.md", "row-1\nrow-mine\n");
    commit("append");
    spawnSync("git", ["update-ref", "refs/remotes/origin/main", "main"], { cwd: dir });
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: localEnv() });
    expect(result.status, result.stderr).toBe(0);
  });

  it("fails a branch that drops a line the file had at its merge base", () => {
    const { dir, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\nrow-theirs\n");
    commit("base, carrying another lane's row");
    spawnSync("git", ["update-ref", "refs/remotes/origin/main", "main"], { cwd: dir });
    spawnSync("git", ["checkout", "-q", "-b", "work"], { cwd: dir });
    // the branch replaces the file with an older copy to escape a conflict, dropping a line it started with
    write("docs/DECISIONS.md", "row-1\nrow-mine\n");
    commit("mine, on an older copy");
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: localEnv() });
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("docs/DECISIONS.md would lose 1 line(s) it had at its merge base");
    expect(result.stderr).toContain("row-theirs");
  });

  it("passes a branch whose CI outlives a merge: a row another lane adds after the branch started is not a lost line", () => {
    const { dir, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    commit("base");
    spawnSync("git", ["checkout", "-q", "-b", "work"], { cwd: dir });
    write("docs/DECISIONS.md", "row-1\nrow-mine\n");
    commit("append my row");
    // another lane lands on main while this branch's CI is still running
    spawnSync("git", ["checkout", "-q", "main"], { cwd: dir });
    write("docs/DECISIONS.md", "row-1\nrow-theirs\n");
    commit("their row lands mid-CI");
    spawnSync("git", ["update-ref", "refs/remotes/origin/main", "main"], { cwd: dir });
    spawnSync("git", ["checkout", "-q", "work"], { cwd: dir });
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: localEnv() });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).not.toContain("row-theirs");
  });

  it("ignores a file the branch never touched", () => {
    const { dir, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    write("docs/plans/assignments.json", "{\"tasks\":[]}\n");
    commit("base");
    write("docs/DECISIONS.md", "row-1\nrow-theirs\n");
    commit("their row");
    spawnSync("git", ["update-ref", "refs/remotes/origin/main", "main"], { cwd: dir });
    spawnSync("git", ["checkout", "-q", "-b", "work", "main~1"], { cwd: dir });
    write("README.md", "unrelated\n");
    commit("unrelated");
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: localEnv() });
    expect(result.status, result.stderr).toBe(0);
  });
});

describe("the shared-file drift check on a pull-request merge ref", () => {
  /**
   * main@T ("row-1\nrow-keep\n"), a PR branch from T that appends "row-mine\n", the GitHub pull-request
   * merge ref created by merging the head into T (`merge(T, head)`), then main advances to T′ with
   * "row-theirs2\n" and origin/main is T′ while the job still has the merge ref checked out.
   */
  function mergeRefRace() {
    const { dir, git, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    commit("base");
    write("docs/DECISIONS.md", "row-1\nrow-keep\n");
    commit("T");
    const T = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "-b", "work");
    write("docs/DECISIONS.md", "row-1\nrow-keep\nrow-mine\n");
    commit("mine");
    const H = git("rev-parse", "HEAD").stdout.trim();
    // GitHub builds refs/pull/<n>/merge away from main: first parent is T, second parent is the head.
    git("checkout", "-q", "-b", "merge-ref", T);
    git("merge", "-q", "--no-ff", "work", "-m", `Merge ${H} into ${T}`);
    const M = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "main");
    write("docs/DECISIONS.md", "row-1\nrow-keep\nrow-theirs2\n");
    commit("T2");
    git("update-ref", "refs/remotes/origin/main", "main");
    git("checkout", "-q", M);
    return { dir, git, write, commit, T, H, M };
  }

  it("passes the GitHub merge ref after main advances (the CI race)", () => {
    const { dir, T } = mergeRefRace();
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: pullMergeEnv() });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).not.toContain("row-theirs2");
    expect(T).toMatch(/^[0-9a-f]{40}$/);
  });

  it("still fails a merge ref whose merged result drops a line main carries", () => {
    const { dir, git, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    commit("base");
    write("docs/DECISIONS.md", "row-1\nrow-keep\n");
    commit("T");
    const T = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "-b", "work");
    write("docs/DECISIONS.md", "row-1\nrow-mine\n");
    commit("mine");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "work", "-m", "Merge merge ref");
    const M = git("rev-parse", "HEAD").stdout.trim();
    git("update-ref", "refs/remotes/origin/main", T);
    git("checkout", "-q", M);
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: pullMergeEnv() });
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("docs/DECISIONS.md would lose 1 line(s) it had at its merge base");
    expect(result.stderr).toContain("row-keep");
  });

  it("compares with the merge base on a non-pull-request ref, so main advancing after the branch point does not fail it", () => {
    const { dir } = mergeRefRace();
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_REF: "refs/heads/feature" } });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).not.toContain("row-theirs2");
  });
});
