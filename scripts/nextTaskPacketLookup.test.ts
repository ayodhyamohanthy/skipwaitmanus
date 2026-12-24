// @vitest-environment node
import { describe, expect, it } from "vitest";
import { packetExistsAt } from "./next-task.mjs";

// PICKER-speed-dec16: the task list names 742 distinct packets and the old lookup spent one `git cat-file -e` per
// packet on every read pass, which measured 7.5 s of a run on main. One listing answers all of them.
const SHA = "a".repeat(40);

describe("packet existence is one listing, not one process per row", () => {
  it("answers every packet from one ls-tree and never spawns per packet", () => {
    const calls: string[][] = [];
    const read = (...args: string[]) => { calls.push(args); return args[0] === "ls-tree" ? "docs/plans/a.md\ndocs/plans/b.md\n" : null; };
    const exists = packetExistsAt(SHA, read as never);
    expect([exists("docs/plans/a.md"), exists("docs/plans/b.md"), exists("docs/plans/missing.md"), exists("docs/plans/a.md")])
      .toEqual([true, true, false, true]);
    expect(calls).toEqual([["ls-tree", "-r", "--name-only", SHA]]);
  });

  it("falls back to the per-path check when the listing cannot be read", () => {
    const calls: string[][] = [];
    const read = (...args: string[]) => {
      calls.push(args);
      if (args[0] === "ls-tree") return null;
      return args[2] === `${SHA}:docs/plans/a.md` ? "" : null;
    };
    const exists = packetExistsAt(SHA, read as never);
    expect(exists("docs/plans/a.md")).toBe(true);
    expect(exists("docs/plans/missing.md")).toBe(false);
    expect(calls.filter(args => args[0] === "cat-file")).toHaveLength(2);
  });

  it("still refuses a commit that is not a full lowercase sha", () => {
    expect(() => packetExistsAt("abc")).toThrow(TypeError);
  });
});
