// PICKER-speed-dec16 (D-520 (3)): another worktree's uncommitted work is saved to origin without touching it, so a
// session the picker handed the branch to continues instead of reporting the row blocked for days.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { excludedReason, parseNameStatus, salvage, salvageRefName } from "./salvage-worktree.mjs";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

describe("salvage rules", () => {
  it("never saves secrets, keys, captures or files over 1 MB, and saves ordinary source", () => {
    for (const f of [".env", ".env.local", "server/.env.production", "secrets.json", "deploy-token.txt", "id_ed25519", "cert.pem", "shot.png", "trace.har", "out.zip"]) {
      expect(excludedReason(f, 10)).not.toBeNull();
    }
    for (const f of ["server/_core/tokenStore.ts", "server/_core/testCredentialGuard.test.ts", "docs/plans/X.md", "scripts/a.mjs"]) {
      expect(excludedReason(f, 10)).toBeNull();
    }
    expect(excludedReason("big.json", 2 * 1024 * 1024)).toBe("over 1 MB");
    expect(excludedReason("gone.ts", null)).toBeNull();
  });

  it("names the ref after the branch and a UTC stamp, under agent/salvage/", () => {
    expect(salvageRefName("agent/queue/firstvisit-job-levels", new Date("2026-12-16T05:06:07Z"))).toBe("agent/salvage/firstvisit-job-levels-20261216050607");
    expect(salvageRefName(null, new Date("2026-12-16T05:06:07Z"))).toBe("agent/salvage/detached-20261216050607");
  });

  it("parses NUL-separated name-status output", () => {
    expect(parseNameStatus("M\0a.ts\0A\0dir/b c.ts\0D\0x\0")).toEqual([
      { status: "M", file: "a.ts" }, { status: "A", file: "dir/b c.ts" }, { status: "D", file: "x" },
    ]);
  });
});

describe("salvage on a real clone", () => {
  let root: string, origin: string, clone: string, other: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "salvage-test-"));
    origin = path.join(root, "origin.git");
    clone = path.join(root, "clone");
    other = path.join(root, "other");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin]);
    execFileSync("git", ["init", "-q", "-b", "main", clone]);
    git(clone, "config", "user.email", "t@example.com");
    git(clone, "config", "user.name", "T");
    writeFileSync(path.join(clone, ".gitignore"), "ignored.log\n");
    writeFileSync(path.join(clone, "a.ts"), "one\n");
    writeFileSync(path.join(clone, "gone.ts"), "bye\n");
    git(clone, "add", "-A");
    git(clone, "commit", "-q", "-m", "base");
    git(clone, "remote", "add", "origin", origin);
    git(clone, "push", "-q", "origin", "main");
    git(clone, "branch", "agent/queue/t");
    git(clone, "worktree", "add", "-q", other, "agent/queue/t");
    // The quiet holder's state: an unpushed commit, staged and unstaged edits, a new file, a deletion, and files never saved.
    writeFileSync(path.join(other, "a.ts"), "two\n");
    git(other, "commit", "-q", "-am", "unpushed work");
    writeFileSync(path.join(other, "a.ts"), "three\n");
    writeFileSync(path.join(other, "new.ts"), "fresh\n");
    git(other, "add", "new.ts");
    writeFileSync(path.join(other, "untracked.ts"), "loose\n");
    rmSync(path.join(other, "gone.ts"));
    writeFileSync(path.join(other, ".env"), "SECRET=1\n");
    writeFileSync(path.join(other, "capture.png"), "png");
    writeFileSync(path.join(other, "ignored.log"), "log\n");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const snapshot = () => ({
    status: git(other, "status", "--porcelain=v1", "--untracked-files=all"),
    index: readFileSync(path.join(clone, ".git", "worktrees", "other", "index")).toString("base64"),
    files: ["a.ts", "new.ts", "untracked.ts", ".env", "capture.png", "ignored.log"].map(f => readFileSync(path.join(other, f), "utf8")),
    head: git(other, "rev-parse", "HEAD"),
    mtime: statSync(path.join(other, "a.ts")).mtimeMs,
  });

  it("pushes the dirty state and unpushed commits, leaves the folder byte-identical, and skips secrets and images", () => {
    const before = snapshot();
    const result = salvage({ folder: other, as: "Claude Code · t1", cwd: clone, now: new Date("2026-12-16T00:00:00Z") });
    expect(snapshot()).toEqual(before);
    expect(result.saved).toBe(true);
    expect(result.ref).toBe("agent/salvage/t-20261216000000");
    expect(result.files.map((f: { file: string }) => f.file).sort()).toEqual(["a.ts", "gone.ts", "new.ts", "untracked.ts"]);
    expect(result.skipped.map((s: { file: string }) => s.file).sort()).toEqual([".env", "capture.png"]);
    const saved = git(origin, "rev-parse", `refs/heads/${result.ref}`);
    expect(saved).toBe(result.commit);
    expect(git(origin, "show", `${saved}:a.ts`)).toBe("three");
    expect(git(origin, "show", `${saved}:untracked.ts`)).toBe("loose");
    expect(git(origin, "ls-tree", "--name-only", saved)).not.toMatch(/\.env|capture\.png|ignored\.log|gone\.ts/);
    expect(git(origin, "log", "--format=%s", saved)).toContain("unpushed work");
    expect(git(origin, "log", "-1", "--format=%s", saved)).toContain("saved by Claude Code · t1 (D-520 (3))");
  });

  it("lets the new session continue in a detached worktree and push to the branch", () => {
    git(clone, "push", "-q", "origin", "main:agent/queue/t");
    const result = salvage({ folder: other, as: "S · 1", cwd: clone });
    const mine = path.join(root, "mine");
    git(clone, "fetch", "-q", "origin");
    git(clone, "worktree", "add", "-q", "--detach", mine, "origin/agent/queue/t");
    git(mine, "config", "user.email", "t@example.com");
    git(mine, "config", "user.name", "T");
    git(mine, "merge", "-q", "--no-edit", result.commit);
    git(mine, "push", "-q", "origin", "HEAD:agent/queue/t");
    expect(git(origin, "show", "agent/queue/t:a.ts")).toBe("three");
  });

  it("dry run pushes nothing; a clean worktree saves nothing; a folder of another clone is refused", () => {
    const dry = salvage({ folder: other, as: "S · 1", cwd: clone, dryRun: true });
    expect(dry.saved).toBe(true);
    expect(git(origin, "for-each-ref", "refs/heads/agent/salvage/")).toBe("");
    git(other, "stash", "-q", "--include-untracked");
    rmSync(path.join(other, ".env"), { force: true });
    rmSync(path.join(other, "capture.png"), { force: true });
    expect(salvage({ folder: other, as: "S · 1", cwd: clone })).toMatchObject({ saved: false, reason: "no uncommitted changes" });
    const stranger = path.join(root, "stranger");
    mkdirSync(stranger);
    execFileSync("git", ["init", "-q", stranger]);
    expect(() => salvage({ folder: stranger, as: "S · 1", cwd: clone })).toThrow(/not a worktree of this clone/);
    expect(() => salvage({ folder: other, as: "", cwd: clone })).toThrow(/--as/);
  });
});
