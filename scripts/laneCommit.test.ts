// @vitest-environment node
/**
 * PROCESS-lane-attribution (29 Dec 2026): the guard must refuse a mixed index and must never refuse an ordinary
 * commit. Both are run here against a real git repository, because the rule is about what git actually stages, not
 * about what a mock says it stages.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");
const GUARD = join(root, "scripts/laneGuard.mjs");
const COMMIT = join(root, "scripts/laneCommit.mjs");

const repos: string[] = [];

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "lane-guard-"));
  repos.push(dir);
  const git = (args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" });
  git(["init", "-q"]);
  git(["-c", "user.email=lane@skipwait.me", "-c", "user.name=Instinct Build Lane", "config", "user.email", "lane@skipwait.me"]);
  git(["config", "user.name", "Instinct Build Lane"]);
  return { dir, git };
}

function write(dir: string, path: string, text: string) {
  writeFileSync(join(dir, path), text);
}

/** Run a script in the repo and return its exit code and output instead of throwing on a non-zero exit. */
function run(script: string, args: string[], cwd: string, env: Record<string, string> = {}) {
  try {
    const out = execFileSync("node", [script, ...args], { cwd, encoding: "utf8", env: { ...process.env, ...env }, stdio: "pipe" });
    return { code: 0, out };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failed.status ?? 1, out: `${failed.stdout ?? ""}${failed.stderr ?? ""}` };
  }
}

afterEach(() => {
  while (repos.length) rmSync(repos.pop()!, { recursive: true, force: true });
});

describe("the lane guard", () => {
  it("never refuses an ordinary commit: with nothing declared there is nothing to compare", () => {
    const { dir, git } = repo();
    write(dir, "one.txt", "one\n");
    git(["add", "one.txt"]);
    const result = run(GUARD, ["pre-commit"], dir);
    expect(result.code).toBe(0);
    expect(result.out).toBe("");
  });

  it("refuses a mixed index and names the path the lane did not name", () => {
    const { dir, git } = repo();
    write(dir, "mine.txt", "mine\n");
    write(dir, "another-branch.txt", "someone else's work\n");
    git(["add", "mine.txt", "another-branch.txt"]);
    const result = run(GUARD, ["pre-commit"], dir, { LANE_PATHS: "mine.txt" });
    expect(result.code).toBe(1);
    expect(result.out).toContain("refusing this commit");
    expect(result.out).toContain("another-branch.txt");
    expect(result.out).not.toContain("  mine.txt\n");
  });

  it("passes when the lane named everything that is staged", () => {
    const { dir, git } = repo();
    write(dir, "mine.txt", "mine\n");
    write(dir, "also-mine.txt", "mine too\n");
    git(["add", "mine.txt", "also-mine.txt"]);
    const result = run(GUARD, ["pre-commit"], dir, { LANE_PATHS: "mine.txt,also-mine.txt" });
    expect(result.code).toBe(0);
  });

  it("adds the trailer when the lane id is known, and leaves the message alone when it is not", () => {
    const { dir } = repo();
    write(dir, "msg", "subject line\n");
    const withLane = run(GUARD, ["commit-msg", join(dir, "msg")], dir, { LANE_ID: "agent-01TESTLANE" });
    expect(withLane.code).toBe(0);
    expect(readFileSync(join(dir, "msg"), "utf8")).toBe("subject line\n\nLane: agent-01TESTLANE\n");

    write(dir, "msg2", "subject line\n");
    const withoutLane = run(GUARD, ["commit-msg", join(dir, "msg2")], dir);
    expect(withoutLane.code).toBe(0);
    expect(readFileSync(join(dir, "msg2"), "utf8")).toBe("subject line\n");
  });

  it("laneCommit commits what the lane named and carries the trailer", () => {
    const { dir, git } = repo();
    write(dir, "mine.txt", "mine\n");
    write(dir, "untouched.txt", "not staged at all\n");
    git(["add", "mine.txt"]);
    write(dir, "message", "lane work\n");
    const result = run(COMMIT, ["--lane", "agent-01TESTLANE", "--message-file", join(dir, "message"), "--", "mine.txt"], dir);
    expect(result.code).toBe(0);
    expect(git(["log", "-1", "--format=%B"])).toContain("Lane: agent-01TESTLANE");
    // Explicit paths: the commit is exactly what the lane named, and nothing else enters it.
    expect(git(["show", "--name-only", "--format=", "HEAD"]).trim()).toBe("mine.txt");
    expect(git(["status", "--porcelain"])).toContain("?? untouched.txt");
    expect(git(["status", "--porcelain"])).not.toContain("mine.txt");
  });

  // PROCESS-lane-attribution (29 Dec 2026): the row says "a commit made by any lane carries its own identity", and
  // a hook nobody installs is documentation. This is the only test that proves the sentence: a fresh clone, synced
  // by the installer, making a plain `git commit -m` with no helper and no lane environment, and the trailer is
  // there anyway.
  it("a fresh clone synced by the installer carries the trailer on a plain git commit, with no helper and no environment", () => {
    const { dir, git } = repo();
    // A lane clone on a normal machine has no core.hooksPath of its own. This sandbox sets one for every command
    // through GIT_CONFIG_PARAMETERS, so the clean environment below drops that too - otherwise git skips .git/hooks
    // and the test would pass or fail on the sandbox rather than on the installer.
    const clean = () => {
      const env: Record<string, string> = { ...process.env } as Record<string, string>;
      for (const key of ["LANE_ID", "INSTINCT_AGENT_ID", "AGENT_ID", "GIT_CONFIG_PARAMETERS", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM"]) delete env[key];
      return env;
    };
    const spawn = (args: string[], env: Record<string, string>) => {
      try {
        return { code: 0, out: execFileSync(args[0], args.slice(1), { cwd: dir, encoding: "utf8", env, stdio: "pipe" }) };
      } catch (error) {
        const failed = error as { status?: number; stdout?: string; stderr?: string };
        return { code: failed.status ?? 1, out: `${failed.stdout ?? ""}${failed.stderr ?? ""}` };
      }
    };

    const installed = spawn(["node", join(root, "scripts/sync-clone.mjs"), "--install-hook"], { ...clean(), LANE_ID: "agent-01FRESHCLONE" });
    expect(installed.out).toContain("lane attribution on");
    expect(installed.code).toBe(0);
    expect(git(["config", "--get", "lane.id"]).trim()).toBe("agent-01FRESHCLONE");

    write(dir, "one.txt", "one\n");
    git(["add", "one.txt"]);
    // No lane id in the environment and no helper - just git. Auto-push is off so the test stays off the network.
    const committed = spawn(["git", "commit", "-m", "plain commit"], { ...clean(), SKIPWAIT_AUTO_SYNC: "off" });
    expect(committed.code).toBe(0);
    expect(git(["log", "-1", "--format=%(trailers:key=Lane,valueonly)"])).toContain("agent-01FRESHCLONE");
  });

  it("laneCommit refuses a mixed index rather than quietly dropping the rest", () => {
    const { dir, git } = repo();
    write(dir, "mine.txt", "mine\n");
    write(dir, "another-branch.txt", "someone else's work\n");
    git(["add", "mine.txt", "another-branch.txt"]);
    write(dir, "message", "lane work\n");
    const result = run(COMMIT, ["--lane", "agent-01TESTLANE", "--message-file", join(dir, "message"), "--", "mine.txt"], dir);
    expect(result.code).toBe(1);
    expect(result.out).toContain("another-branch.txt");
    // Nothing was committed: the refusal happens before git sees a message.
    const committed = (() => { try { git(["rev-parse", "--verify", "HEAD"]); return true; } catch { return false; } })();
    expect(committed).toBe(false);
  });
});
