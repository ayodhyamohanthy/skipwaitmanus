import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lostLines, mergeGroupEntryHeads, mergeGroupOf, resolveBase, resolveHead, runSharedFileDrift } from "./sharedFileDrift.mjs";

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

  it("does not report a line the PR changed that existed at its fork point", () => {
    expect(lostLines(
      'row-1\n  "status": "todo",\n',
      'row-1\n  "status": "done",\n',
      'row-1\n  "status": "todo",\n',
    )).toEqual([]);
  });

  it("does not report an owns line that only gained a comma when the PR appended to its list", () => {
    expect(lostLines(
      '        "scripts/a.mjs"\n      ],\n',
      '        "scripts/a.mjs",\n        "scripts/b.mjs"\n      ],\n',
      '        "scripts/a.mjs"\n      ],\n',
    )).toEqual([]);
  });

  it("reports a line main added after the fork point that the head lacks", () => {
    expect(lostLines(
      'row-1\n  "status": "todo",\n  "their-row"\n',
      'row-1\n  "status": "done",\n',
      'row-1\n  "status": "todo",\n',
    )).toEqual([{ line: '  "their-row"', missing: 1 }]);
  });

  it("counts only the copies main added after the fork point", () => {
    expect(lostLines("x\nx\n", "x\n", "x\n")).toEqual([{ line: "x", missing: 1 }]);
    expect(lostLines("x\nx\n", "", "x\n")).toEqual([{ line: "x", missing: 1 }]);
  });
});

describe("resolveHead", () => {
  it("uses HEAD without a pull-request merge ref", () => {
    expect(resolveHead({})).toBe("HEAD");
    expect(resolveHead({ GITHUB_REF: "refs/heads/main" })).toBe("HEAD");
  });

  it("uses the merge ref's second parent (HEAD^2, the PR head) on a pull request", () => {
    const sha = "b".repeat(40);
    expect(resolveHead({ GITHUB_REF: "refs/pull/12/merge" }, () => `${sha}\n`)).toBe(sha);
  });

  it("falls back to HEAD when HEAD^2 cannot be read", () => {
    const boom = () => {
      throw new Error("no second parent");
    };
    expect(resolveHead({ GITHUB_REF: "refs/pull/12/merge" }, boom)).toBe("HEAD");
    expect(resolveHead({ GITHUB_REF: "refs/pull/12/merge" }, () => "")).toBe("HEAD");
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

  it("fails the incident: a branch holding an older copy of a file main has moved on", () => {
    const { dir, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    commit("base");
    // main moves on: another lane adds its row
    write("docs/DECISIONS.md", "row-1\nrow-theirs\n");
    commit("their row");
    spawnSync("git", ["update-ref", "refs/remotes/origin/main", "main"], { cwd: dir });
    // the branch reverts to the base copy to escape a conflict, then adds its own row
    spawnSync("git", ["checkout", "-q", "-b", "work", "main~1"], { cwd: dir });
    write("docs/DECISIONS.md", "row-1\nrow-mine\n");
    commit("mine, on a stale copy");
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: localEnv() });
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("docs/DECISIONS.md would lose 1 line(s) main carries");
    expect(result.stderr).toContain("row-theirs");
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

  it("passes a merge ref whose head edits a line that existed at its fork point", () => {
    const { dir, git, write, commit } = repo();
    write("docs/DECISIONS.md", 'row-1\n  "status": "todo",\n');
    commit("base");
    write("docs/DECISIONS.md", 'row-1\n  "status": "todo",\nrow-theirs\n');
    commit("main moves on");
    const T = git("rev-parse", "HEAD").stdout.trim();
    // The PR forks at T and marks its own row done: the line it changes already existed at its fork.
    git("checkout", "-q", "-b", "work", T);
    write("docs/DECISIONS.md", 'row-1\n  "status": "done",\nrow-theirs\nrow-mine\n');
    commit("mine");
    const H = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "-b", "merge-ref", T);
    git("merge", "-q", "--no-ff", "work", "-m", `Merge ${H} into ${T}`);
    expect(git("status", "--porcelain").stdout).toBe("");
    const M = git("rev-parse", "HEAD").stdout.trim();
    git("update-ref", "refs/remotes/origin/main", T);
    git("checkout", "-q", M);
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: pullMergeEnv() });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).not.toContain("would lose");
  });

  it("still fails a merge ref whose merged result drops a line main added after the fork", () => {
    const { dir, git, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    commit("base");
    write("docs/DECISIONS.md", "row-1\nrow-keep\n");
    commit("main adds a row after the fork");
    const T = git("rev-parse", "HEAD").stdout.trim();
    // The PR forked at base (main~1); main added row-keep after the fork and the merge drops it.
    git("checkout", "-q", "-b", "work", "main~1");
    write("docs/DECISIONS.md", "row-1\nrow-mine\n");
    commit("mine, on the fork copy");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-X", "theirs", "work", "-m", "Merge merge ref");
    const M = git("rev-parse", "HEAD").stdout.trim();
    git("update-ref", "refs/remotes/origin/main", T);
    git("checkout", "-q", M);
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: pullMergeEnv() });
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("docs/DECISIONS.md would lose 1 line(s) main carries");
    expect(result.stderr).toContain("row-keep");
  });

  it("keeps comparing with origin/main when the ref is not a pull-request merge ref", () => {
    const { dir } = mergeRefRace();
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_REF: "refs/heads/feature" } });
    expect(result.status, result.stderr).toBe(1);
    expect(result.stderr).toContain("row-theirs2");
  });
});

describe("mergeGroupOf", () => {
  const base = "a".repeat(40);
  const head = "b".repeat(40);

  it("returns null off a merge_group event without reading an event file", () => {
    expect(mergeGroupOf({}, () => {
      throw new Error("unexpected read");
    })).toBeNull();
    expect(mergeGroupOf({ GITHUB_EVENT_NAME: "pull_request" })).toBeNull();
  });

  it("reads base_sha and head_sha from the merge_group payload", () => {
    const read = () => ({ merge_group: { base_sha: base, head_sha: head } });
    expect(mergeGroupOf({ GITHUB_EVENT_NAME: "merge_group", GITHUB_EVENT_PATH: "event.json" }, read))
      .toEqual({ baseSha: base, headSha: head });
  });

  it("refuses a payload that carries no base_sha or head_sha", () => {
    const env = { GITHUB_EVENT_NAME: "merge_group", GITHUB_EVENT_PATH: "event.json" };
    expect(() => mergeGroupOf(env, () => ({ merge_group: { head_sha: head } }))).toThrow(/base_sha/);
    expect(() => mergeGroupOf(env, () => ({}))).toThrow(/base_sha/);
  });
});

function inDir<T>(dir: string, fn: () => T): T {
  const cwd = process.cwd();
  try {
    process.chdir(dir);
    return fn();
  } finally {
    process.chdir(cwd);
  }
}

function mergeGroupEvent(dir: string, baseSha: string, headSha: string) {
  const eventPath = join(dir, "merge-group-event.json");
  writeFileSync(eventPath, JSON.stringify({ merge_group: { base_sha: baseSha, head_sha: headSha, base_ref: "refs/heads/main" } }));
  return eventPath;
}

/** Run the check in `dir` on a merge-group event, capturing its output. */
function runOnMergeGroup(dir: string, baseSha: string, headSha: string) {
  const eventPath = mergeGroupEvent(dir, baseSha, headSha);
  const saved = { name: process.env.GITHUB_EVENT_NAME, path: process.env.GITHUB_EVENT_PATH, ref: process.env.GITHUB_REF };
  const output: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...args) => void output.push(args.join(" ")));
  const error = vi.spyOn(console, "error").mockImplementation((...args) => void output.push(args.join(" ")));
  try {
    return inDir(dir, () => {
      process.env.GITHUB_EVENT_NAME = "merge_group";
      process.env.GITHUB_EVENT_PATH = eventPath;
      process.env.GITHUB_REF = "refs/heads/gh-readonly-queue/main/pr-10-" + headSha;
      return { code: runSharedFileDrift(), out: output.join("\n") };
    });
  } finally {
    log.mockRestore();
    error.mockRestore();
    if (saved.name === undefined) delete process.env.GITHUB_EVENT_NAME; else process.env.GITHUB_EVENT_NAME = saved.name;
    if (saved.path === undefined) delete process.env.GITHUB_EVENT_PATH; else process.env.GITHUB_EVENT_PATH = saved.path;
    if (saved.ref === undefined) delete process.env.GITHUB_REF; else process.env.GITHUB_REF = saved.ref;
  }
}

describe("mergeGroupEntryHeads", () => {
  it("reads every entry head from the group's merge commits, newest first", () => {
    const { dir, git, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\nrow-2\nrow-3\n");
    commit("base");
    const base = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "-b", "p1");
    write("docs/DECISIONS.md", "row-p1\nrow-1\nrow-2\nrow-3\n");
    commit("p1");
    const h1 = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "-b", "p2", base);
    write("docs/DECISIONS.md", "row-1\nrow-2\nrow-3\nrow-p2\n");
    commit("p2");
    const h2 = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "-b", "group", base);
    git("merge", "-q", "--no-ff", "p1", "-m", "merge p1");
    git("merge", "-q", "--no-ff", "p2", "-m", "merge p2");
    const head = git("rev-parse", "HEAD").stdout.trim();
    expect(inDir(dir, () => mergeGroupEntryHeads(base, head))).toEqual([h2, h1]);
  });

  it("treats a single entry with no merge commit as the group head", () => {
    const { dir, git, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    commit("base");
    const base = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "-b", "p1");
    write("docs/DECISIONS.md", "row-1\nrow-p1\n");
    commit("p1");
    const h1 = git("rev-parse", "HEAD").stdout.trim();
    expect(inDir(dir, () => mergeGroupEntryHeads(base, h1))).toEqual([h1]);
  });
});

describe("the shared-file drift check on a merge group", () => {
  it("passes a group whose entries append their own lines", () => {
    const { dir, git, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\nanchor-a\nanchor-b\n");
    commit("base");
    const base = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "-b", "p1");
    write("docs/DECISIONS.md", "row-1\nrow-p1\nanchor-a\nanchor-b\n");
    commit("p1");
    git("checkout", "-q", "-b", "p2", base);
    write("docs/DECISIONS.md", "row-1\nanchor-a\nanchor-b\nrow-p2\n");
    commit("p2");
    git("checkout", "-q", "-b", "group", base);
    git("merge", "-q", "--no-ff", "p1", "-m", "merge p1");
    git("merge", "-q", "--no-ff", "p2", "-m", "merge p2");
    const head = git("rev-parse", "HEAD").stdout.trim();
    const result = runOnMergeGroup(dir, base, head);
    expect(result.code, result.out).toBe(0);
    expect(result.out).toContain("merge group's 2 entries touch still carry main's lines");
  });

  it("fails a group with an entry that drops a line main added after its fork", () => {
    const { dir, git, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    commit("base");
    git("checkout", "-q", "-b", "work");
    write("docs/DECISIONS.md", "row-1\nrow-mine\n");
    commit("mine, on the fork copy");
    const entry = git("rev-parse", "HEAD").stdout.trim();
    git("checkout", "-q", "main");
    write("docs/DECISIONS.md", "row-1\nrow-keep\n");
    commit("main adds a row after the fork");
    const base = git("rev-parse", "HEAD").stdout.trim();
    git("merge", "-q", "--no-ff", "-X", "theirs", "work", "-m", "merge entry into main");
    const head = git("rev-parse", "HEAD").stdout.trim();
    const result = runOnMergeGroup(dir, base, head);
    expect(result.code, result.out).toBe(1);
    expect(result.out).toContain("docs/DECISIONS.md would lose 1 line(s) main carries");
    expect(result.out).toContain("row-keep");
    expect(result.out).toContain(`merge-group entry ${entry.slice(0, 8)}`);
  });

  it("fails closed when the merge_group payload cannot be read", () => {
    const { dir } = repo();
    const savedName = process.env.GITHUB_EVENT_NAME;
    const savedPath = process.env.GITHUB_EVENT_PATH;
    const output: string[] = [];
    const error = vi.spyOn(console, "error").mockImplementation((...args) => void output.push(args.join(" ")));
    let code = 0;
    try {
      inDir(dir, () => {
        process.env.GITHUB_EVENT_NAME = "merge_group";
        process.env.GITHUB_EVENT_PATH = join(dir, "missing.json");
        code = runSharedFileDrift();
      });
    } finally {
      error.mockRestore();
      if (savedName === undefined) delete process.env.GITHUB_EVENT_NAME; else process.env.GITHUB_EVENT_NAME = savedName;
      if (savedPath === undefined) delete process.env.GITHUB_EVENT_PATH; else process.env.GITHUB_EVENT_PATH = savedPath;
    }
    expect(code).toBe(1);
    expect(output.join("\n")).toContain("could not read the merge group payload");
  });
});

describe("the CI workflow", () => {
  it("runs the drift check on pull_request and merge_group", () => {
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    const job = ci.split("\n  queue-shared-file-drift:\n")[1]?.split(/\n  [a-z][\w-]*:\n/)[0] ?? "";
    expect(job).toContain("if: ${{ github.event_name == 'pull_request' || github.event_name == 'merge_group' }}");
    expect(job).toContain("fetch-depth: 0");
  });
});
