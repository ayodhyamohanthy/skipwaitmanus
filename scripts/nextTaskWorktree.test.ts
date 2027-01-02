// PICKER-session-worktree (D-388): two sessions on one machine never share a working folder.
// Every printed `git worktree add ../skipwaitmanus-wt/<dir>` carries the claiming session's tag,
// and every hand-out says to stop rather than reuse a folder holding uncommitted changes.
import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderPick, worktreeDirFor } from "./nextTaskText.mjs";

const task = {
  id: "T", title: "Task", tier: 2, lane: "l", packet: "docs/plans/T.md", branch: "agent/queue/t",
  row: "D-212", status: "todo", dependsOn: [], sharedRow: true,
};
const tier1 = { ...task, tier: 1 };

/** One pick of every kind whose hand-out creates a worktree. */
const picks = {
  build: { kind: "build", task },
  takeover: { kind: "takeover", task, work: "agent/queue/t", since: 0, from: "Old · 0000" },
  green: { kind: "green", task, work: "agent/queue/t", pr: "#1", since: 0, from: "Old · 0000" },
  land: { kind: "land", task, work: "agent/queue/t", pr: "#1" },
  review: { kind: "review", task: tier1, work: "agent/queue/t", pr: "#1", lock: "agent/review/t" },
  fix: { kind: "fix", task: tier1, work: "agent/queue/t", pr: "#1", lock: "agent/review/t" },
  architect: { kind: "architect", task: { ...task, status: "architect", packet: null }, lock: "agent/architect/t", lockExists: true },
  resync: { kind: "resync", task, lock: "agent/architect/t", lockExists: true, decisions: [] },
  "fix-main": { kind: "fix-main", sha: "c".repeat(40), url: "u", lock: "agent/queue/fix-main-cccccccc" },
};

const dirsIn = (text: string) => [...text.matchAll(/\.\.\/skipwaitmanus-wt\/([^\s`]+)/g)].map(m => m[1]);
const render = (pick: object, who: string) => renderPick(pick, { who, date: "2026-11-24", claimed: true });

describe("PICKER-session-worktree: per-session worktree folders (D-388)", () => {
  for (const [kind, pick] of Object.entries(picks)) {
    it(`${kind}: two sessions get different folders, each ending with its own tag`, () => {
      const a = dirsIn(render(pick, "Alpha · aa11"));
      const b = dirsIn(render(pick, "Beta · bb22"));
      expect(a.length).toBeGreaterThan(0);
      expect(b).toHaveLength(a.length);
      for (const dir of a) expect(dir.endsWith("-aa11")).toBe(true);
      for (const dir of b) expect(dir.endsWith("-bb22")).toBe(true);
      for (const dir of a) expect(b).not.toContain(dir);
    });

    it(`${kind}: says to stop, not reuse, a folder that holds uncommitted changes`, () => {
      const text = render(pick, "Alpha · aa11");
      expect(text).not.toContain("if it already exists, use it");
      expect(text).toContain("if it holds uncommitted changes, stop and report instead of using it");
    });
  }

  it("one helper builds every folder from the base name and the session tag", () => {
    expect(worktreeDirFor("d178-read", "Qoder · 2b1b")).toBe("../skipwaitmanus-wt/d178-read-2b1b");
    expect(worktreeDirFor("architect-p", "Claude Code · s9")).toBe("../skipwaitmanus-wt/architect-p-s9");
  });

  it("a name without a session tag still yields a safe, distinct folder", () => {
    expect(worktreeDirFor("t", "Claude Code")).toBe("../skipwaitmanus-wt/t-claude-code");
    expect(worktreeDirFor("t", "Odd/Name · ../x y")).toBe("../skipwaitmanus-wt/t-x-y");
  });
});

// PICKER-worktree-reclaim (owner, 1 Jan 2027): the picker reclaims idle worktrees at most once an hour, and a reclaim
// that errors never fails a pick. Both halves are the point: an unbounded sweep on every pick would be a cost paid
// hundreds of times a day, and a picker that stops handing out work because cleanup broke is worse than a full disk.
describe("reclaimIdleWorktrees", () => {
  const tmp = () => mkdtempSync(join(tmpdir(), "reclaim-"));
  const quiet = { log: () => {}, err: () => {} };

  it("runs once and then stands down for an hour", async () => {
    const { reclaimIdleWorktrees, WORKTREE_RECLAIM_INTERVAL_MS } = await import("./next-task.mjs");
    const commonDir = tmp();
    let calls = 0;
    const run = () => { calls += 1; return { status: 0, stdout: "" }; };
    const now = 1_800_000_000_000;
    expect(reclaimIdleWorktrees({ commonDir, now, run, harness: false, ...quiet }).ran).toBe(true);
    expect(reclaimIdleWorktrees({ commonDir, now: now + 60_000, run, harness: false, ...quiet }).ran).toBe(false);
    expect(reclaimIdleWorktrees({ commonDir, now: now + WORKTREE_RECLAIM_INTERVAL_MS + 1, run, harness: false, ...quiet }).ran).toBe(true);
    expect(calls).toBe(2);
  });

  it("never fails a pick when the sweep throws or exits non-zero", async () => {
    const { reclaimIdleWorktrees } = await import("./next-task.mjs");
    const thrown = reclaimIdleWorktrees({ commonDir: tmp(), now: 1, harness: false, run: () => { throw new Error("spawn failed"); }, ...quiet });
    expect(thrown.ran).toBe(false);
    const failed = reclaimIdleWorktrees({ commonDir: tmp(), now: 1, harness: false, run: () => ({ status: 2, stdout: "" }), ...quiet });
    expect(failed).toMatchObject({ ran: true, status: 2 });
  });
});

// The guard itself: inside a test harness the sweep must stand down, because the suites that spawn this CLI replace
// child_process with fixtures and compare exact output.
describe("reclaimIdleWorktrees in a harness", () => {
  it("stands down and says why", async () => {
    const { reclaimIdleWorktrees } = await import("./next-task.mjs");
    let calls = 0;
    const result = reclaimIdleWorktrees({ commonDir: mkdtempSync(join(tmpdir(), "reclaim-h-")), now: 1, harness: true, run: () => { calls += 1; return { status: 0 }; }, log: () => {}, err: () => {} });
    expect(result).toEqual({ ran: false, reason: "test harness" });
    expect(calls).toBe(0);
  });
});
