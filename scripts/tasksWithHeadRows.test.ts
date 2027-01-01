// QUEUE-row-on-branch (D-166 stays, the round trip goes): a row may travel on the same branch as its
// code, but a branch may never rewrite a row main already has. Each case below pins one half of that.
import { describe, expect, it } from "vitest";
import { tasksWithHeadRows } from "./nextTaskCore.mjs";

const row = (id: string, branch: string, owns: string[] = ["src/a.ts"]) => ({ id, branch, owns, row: "ROADMAP", packet: `docs/plans/${id}.md`, tier: 1, syncedTo: "D-766", status: "todo" });

describe("tasksWithHeadRows", () => {
  it("adds a row that exists only on the branch", () => {
    const merged = tasksWithHeadRows([row("A", "agent/queue/a")], [row("A", "agent/queue/a"), row("B", "agent/queue/b")]);
    expect(merged.map(task => task.id)).toEqual(["A", "B"]);
  });

  it("keeps main's version of a row the branch edited", () => {
    const merged = tasksWithHeadRows([row("A", "agent/queue/a")], [row("A", "agent/queue/hijacked")]);
    expect(merged).toEqual([row("A", "agent/queue/a")]);
  });

  it("does not add a branch that main already gives to another row", () => {
    const merged = tasksWithHeadRows([row("A", "agent/queue/a")], [row("B", "agent/queue/a")]);
    expect(merged.map(task => task.id)).toEqual(["A"]);
  });

  it("ignores a head row without an id or a branch", () => {
    const merged = tasksWithHeadRows([row("A", "agent/queue/a")], [{ branch: "agent/queue/b" }, { id: "C" }, null]);
    expect(merged.map(task => task.id)).toEqual(["A"]);
  });

  it("returns main's list untouched when the branch has no list", () => {
    const main = [row("A", "agent/queue/a")];
    expect(tasksWithHeadRows(main, null)).toBe(main);
    expect(tasksWithHeadRows(main, undefined)).toBe(main);
  });

  it("adds nothing when the branch list is identical to main's", () => {
    const main = [row("A", "agent/queue/a")];
    expect(tasksWithHeadRows(main, [row("A", "agent/queue/a")])).toBe(main);
  });
});
