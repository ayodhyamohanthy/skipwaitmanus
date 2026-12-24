import { describe, expect, it } from "vitest";
import { mergeRows, ownRows } from "./rebaseAssignmentRows.mjs";

// docs/plans/assignments.json is one shared array, so a branch adding a row conflicts with main the moment
// another lane lands. These pin the two things the tool must never get wrong: another lane's rows stay
// untouched, and a row two lanes changed is refused rather than overwritten.
const row = (id: string, title: string) => ({ id, title, status: "todo" });
const doc = (...rows: object[]) => ({ tasks: rows });

describe("the rows a branch owns", () => {
  it("is the rows it added or changed, not the ones it merely carries", () => {
    const base = doc(row("A", "a"), row("B", "b"));
    const mine = doc(row("A", "a"), row("B", "b changed"), row("C", "c"));
    expect(ownRows({ base, mine, main: base }).own.map(r => r.id)).toEqual(["B", "C"]);
  });
  it("refuses a row another lane changed under it", () => {
    const base = doc(row("A", "a"));
    const mine = doc(row("A", "a mine"));
    const main = doc(row("A", "a theirs"));
    expect(ownRows({ base, mine, main })).toMatchObject({ own: [], refused: [{ id: "A" }] });
  });
  it("accepts a row main already carries identically", () => {
    const base = doc(row("A", "a"));
    const mine = doc(row("A", "a"), row("B", "b"));
    expect(ownRows({ base, mine, main: doc(row("A", "a"), row("B", "b")) }).refused).toEqual([]);
  });
});

describe("putting them back", () => {
  it("keeps main's rows and order, replacing its own row where it sits", () => {
    const main = doc(row("A", "a"), row("B", "b"), row("Z", "z"));
    const { doc: merged, added, updated } = mergeRows({ main, own: [row("B", "b mine"), row("C", "c")] });
    expect((merged as { tasks: { id: string; title: string }[] }).tasks.map(r => [r.id, r.title])).toEqual([
      ["A", "a"], ["B", "b mine"], ["Z", "z"], ["C", "c"],
    ]);
    expect({ added, updated }).toEqual({ added: ["C"], updated: ["B"] });
  });
  it("changes nothing when the rows are already there", () => {
    const main = doc(row("A", "a"));
    expect(mergeRows({ main, own: [row("A", "a")] })).toMatchObject({ added: [], updated: [] });
  });
});
