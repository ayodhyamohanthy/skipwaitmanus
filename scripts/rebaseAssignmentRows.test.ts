import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { mergeRows, ownRows, writeOwnRows } from "./rebaseAssignmentRows.mjs";
import { canonicalRowJson, readRowRegister } from "./nextTaskCore.mjs";

const directories: string[] = [];
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "rebase-rows-"));
  directories.push(dir);
  const name = `${"9".repeat(239)}-LAST.json`;
  writeFileSync(join(dir, name), canonicalRowJson({ id: "LAST", title: "keep bytes" }));
  return { dir, name };
}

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
  it("reapplies updates in place and appends two exact positions after the existing maximum", () => {
    const { dir, name } = fixture();
    const before = readFileSync(join(dir, name), "utf8");
    writeOwnRows([row("FIRST", "first"), row("SECOND", "second")], dir);
    expect(readRowRegister(dir).tasks.map(task => task.id)).toEqual(["LAST", "FIRST", "SECOND"]);
    expect(readFileSync(join(dir, name), "utf8")).toBe(before);
    const once = readdirSync(dir).sort();
    writeOwnRows([row("FIRST", "updated"), row("SECOND", "second")], dir);
    expect(readdirSync(dir).sort()).toEqual(once);
    expect(readRowRegister(dir).tasks[1].title).toBe("updated");
  });
  it("validates the entire reapply before changing any file", () => {
    const { dir, name } = fixture();
    const before = readFileSync(join(dir, name), "utf8");
    expect(() => writeOwnRows([row("LAST", "changed"), row("TOO-LONG-" + "X".repeat(255), "bad")], dir)).toThrow();
    expect(readdirSync(dir)).toEqual([name]);
    expect(readFileSync(join(dir, name), "utf8")).toBe(before);
  });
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
