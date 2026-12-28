// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { PROTECTED, classifyLocal } from "./branchHygieneCore.mjs";
import { runLocalCleanup } from "./next-task.mjs";

interface LocalBranch {
  name: string;
  sha: string;
  upstreamGone: boolean;
  inMain: boolean;
  worktree: string | null;
}
const SHA = "a".repeat(40), MAIN = "refs/remotes/origin/main";
const branch = (name: string, extra: Partial<LocalBranch> = {}): LocalBranch =>
  ({ name, sha: SHA, upstreamGone: true, inMain: true, worktree: null, ...extra });

// Every call reads this fixture's current enumerations and ancestry verdicts, never Git or the network.
function fixture(local: LocalBranch[]) {
  const state = { local, refused: new Set<string>() };
  const read = vi.fn((...args: string[]): string | null => {
    if (args[0] === "worktree") return ["worktree /fixture\nHEAD " + SHA, ...state.local.filter(b => b.worktree !== null)
      .map(b => `worktree ${b.worktree}\nHEAD ${b.sha}\nbranch refs/heads/${b.name}`)].join("\n\n");
    if (args[0] === "for-each-ref") return state.local.map(b => `${b.name}\t${b.sha}\t${b.upstreamGone ? "[gone]" : "[ahead 1]"}`).join("\n");
    if (args[0] === "merge-base") return state.local.find(b => b.sha === args[2])?.inMain ? "" : null;
    if (args[0] === "branch") return state.refused.has(args[2]) ? null : "";
    throw new Error(`unexpected cleanup read: ${args.join(" ")}`);
  });
  const log = vi.fn<(message: string) => void>(), err = vi.fn<(message: string) => void>();
  return { state, read, log, err, run: () => runLocalCleanup({ tryGit: read, log, err }) };
}
const ancestryReads = (read: ReturnType<typeof fixture>["read"]) => read.mock.calls.filter(args => args[0] === "merge-base");

describe("classification-first local cleanup cost", () => {
  it("skips ancestry for classifier-independent keeps without changing cleanup results or logs", () => {
    const local = [
      ...PROTECTED.map((name: string, index: number) => branch(name, { sha: String(index).repeat(40) })),
      branch("checked", { sha: "3".repeat(40), worktree: "/fixture/checked", inMain: false }),
      branch("tracked", { sha: "4".repeat(40), upstreamGone: false }),
      branch("unmerged", { sha: "5".repeat(40), inMain: false }),
      branch("merged", { sha: "6".repeat(40) }), branch("refused", { sha: "7".repeat(40) }),
    ];
    const f = fixture(local);
    f.state.refused.add("refused");
    const result = f.run(), rows = classifyLocal({ local });
    expect(result).toEqual({ deleted: ["merged"], kept: rows.filter(r => r.action === "keep"), failed: ["refused"] });
    expect(f.log.mock.calls).toEqual([
      ["LOCAL: deleted 1 of 2 merged local branches whose upstream is gone"],
      ["LOCAL: checked is checked out in /fixture/checked and is NOT in main: its commits exist only in this clone, push them (kept)"],
      ["LOCAL: unmerged upstream is gone but commits are not in main (kept)"],
    ]);
    expect(f.err.mock.calls).toEqual([["branch-cleanup: refused: git branch -d refused"]]);
    expect(f.read.mock.calls.filter(args => args[0] === "branch")).toEqual([["branch", "-d", "merged"], ["branch", "-d", "refused"]]);
    // The checked-out row is kept whatever its ancestry, but the line now says which it is, so it asks too.
    expect(ancestryReads(f.read)).toEqual(["5", "6", "7", "3"].map(c => ["merge-base", "--is-ancestor", c.repeat(40), MAIN]));
  });

  it("rereads changed worktrees, upstreams and main ancestry on the next invocation", () => {
    const checked = branch("checked", { sha: "1".repeat(40), worktree: "/fixture/checked" });
    const tracked = branch("tracked", { sha: "2".repeat(40), upstreamGone: false });
    const unmerged = branch("unmerged", { sha: "3".repeat(40), inMain: false });
    const f = fixture([checked, tracked, unmerged]);
    expect(f.run()).toEqual({ deleted: [], kept: classifyLocal({ local: f.state.local }), failed: [] });
    expect(ancestryReads(f.read)).toEqual([unmerged, checked].map(b => ["merge-base", "--is-ancestor", b.sha, MAIN]));
    f.state.local = [{ ...checked, worktree: null }, { ...tracked, upstreamGone: true }, { ...unmerged, inMain: true }];
    expect(f.run()).toEqual({ deleted: ["checked", "tracked", "unmerged"], kept: [], failed: [] });
    expect(ancestryReads(f.read)).toEqual([unmerged, checked, checked, tracked, unmerged].map(b => ["merge-base", "--is-ancestor", b.sha, MAIN]));
    for (const command of ["worktree", "for-each-ref"]) expect(f.read.mock.calls.filter(args => args[0] === command)).toHaveLength(2);
  });

  it("keeps a gone branch on a null ancestry read without attempting deletion", () => {
    const f = fixture([branch("gone", { inMain: false })]);
    expect(f.run()).toEqual({ deleted: [], kept: [{ name: "gone", sha: SHA, action: "keep", reason: "unmerged-local" }], failed: [] });
    expect(f.read.mock.calls).toHaveLength(3);
    expect(f.err).not.toHaveBeenCalled();
    expect(f.log.mock.calls).toEqual([["LOCAL: gone upstream is gone but commits are not in main (kept)"]]);
  });

  it.each(["worktree", "for-each-ref"])("returns the same empty result when %s is unreadable", command => {
    const f = fixture([branch("gone")]);
    const read = (...args: string[]): string | null => args[0] === command ? null : f.read(...args);
    expect(runLocalCleanup({ tryGit: read, log: f.log, err: f.err })).toEqual({ deleted: [], kept: [], failed: [] });
    expect(ancestryReads(f.read)).toEqual([]);
    expect(f.log).not.toHaveBeenCalled(); expect(f.err).not.toHaveBeenCalled();
  });

  it.each([`bad\tnot-a-sha\t[gone]`, `\t${SHA}\t[gone]`, "bad"])("still validates malformed branch rows: %j", row => {
    const log = vi.fn(), err = vi.fn();
    const read = (command: string): string | null => command === "worktree" ? "worktree /fixture" : command === "for-each-ref" ? row : "";
    const result = runLocalCleanup({ tryGit: read, log, err });
    expect(result).toEqual({ deleted: [], kept: [], failed: [], error: expect.any(Error) });
    expect(result).toMatchObject({ error: { message: expect.stringContaining("branch hygiene: invalid input: local branch") } });
    expect(log).not.toHaveBeenCalled(); expect(err).not.toHaveBeenCalled();
  });

  it.each(["worktree", "for-each-ref", "merge-base", "branch"])("never blocks when the %s reader throws", command => {
    const f = fixture([branch("gone")]), error = new Error("fixture reader crashed");
    const read = (...args: string[]): string | null => {
      if (args[0] === command) throw error;
      return f.read(...args);
    };
    expect(runLocalCleanup({ tryGit: read, log: f.log, err: f.err })).toEqual({ deleted: [], kept: [], failed: [], error });
    expect(f.log).not.toHaveBeenCalled(); expect(f.err).not.toHaveBeenCalled();
  });
});
