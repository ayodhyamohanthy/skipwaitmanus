import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { lostLines } from "./sharedFileDrift.mjs";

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

describe("the shared-file drift check", () => {
  it("passes a branch that appends to a shared file", () => {
    const { dir, write, commit } = repo();
    write("docs/DECISIONS.md", "row-1\n");
    commit("base");
    spawnSync("git", ["checkout", "-q", "-b", "work"], { cwd: dir });
    write("docs/DECISIONS.md", "row-1\nrow-mine\n");
    commit("append");
    spawnSync("git", ["update-ref", "refs/remotes/origin/main", "main"], { cwd: dir });
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" });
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
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" });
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
    const result = spawnSync(process.execPath, [script], { cwd: dir, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
  });
});
