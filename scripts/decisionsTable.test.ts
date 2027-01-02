import { readFileSync } from "node:fs";
import { join } from "node:path";
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decisionIdFromFileName } from "./nextTaskCore.mjs";
import { decisionRows, joinRow, parseRow, splitRow } from "./decisionsTable.mjs";

// A move to one file per decision is only safe if the table can be read and rebuilt exactly. This pins that before
// anything moves: every row round-trips byte for byte, including the 48 whose cells carry pipes inside code spans.
const register = readFileSync(join(process.cwd(), "docs", "DECISIONS.md"), "utf8");
const rows = decisionRows(register);
// D-1275, D-1289: the next id after D-9999 is D-10000, and the picker's parseDecisionFile/parseDecisionRegister
// accept three or more digits with no upper cap. Both register guards follow that width.
const decisionIdPattern = /^D-\d{3,}$/;
const expectDecisionId = (id: string) => expect(id).toMatch(decisionIdPattern);

describe("the decision table reads and rebuilds exactly", () => {
  it.each(["D-004", "D-9999", "D-10000"])("accepts decision ID %s", id => {
    expectDecisionId(id);
  });

  it.each(["D-10", "D-10000x", "xD-10000"])("rejects malformed decision ID %s", id => {
    expect(() => expectDecisionId(id)).toThrow();
  });

  it("finds every decision row", () => {
    // 149 of the register's rows moved to docs/decisions/D-<id>.md on 22 Dec 2026 (oldest first), so the table
    // itself is shorter by exactly that many and the total across the table and the files is unchanged.
    expect(rows.length).toBeGreaterThan(800);
    // The register's invariant through the move: an id is in exactly one place, either the table or its own file, never
    // both. A fixed total would break every time a new decision is written as a file, which is now the normal way.
    const files = readdirSync(new URL("../docs/decisions", import.meta.url)).map(n => decisionIdFromFileName(n)).filter((id): id is string => id !== null);
    const inTable = rows.map(line => parseRow(line).id);
    expect(inTable.filter(id => files.includes(id))).toEqual([]);
    expect(inTable.length + files.length).toBeGreaterThanOrEqual(973);
    expect(rows[0]).toMatch(/^\| D-004 \|/);
  });

  // Rows in the register are malformed in the table itself, not by the reader. Three were listed when the table was
  // whole: D-024 truncated to three cells, D-275 unbalanced backtick, D-1018 bare pipe in prose. D-024 and its
  // truncated cells moved to its own file on 22 Dec 2026 with the first batch, so the two still in the table are the
  // ones the next batch has to repair; the list is kept exact rather than hidden, so a repair stays deliberate.
  const MALFORMED = ["D-275", "D-1018"];
  const wellFormed = rows.filter(line => !MALFORMED.includes(parseRow(line).id));

  it.each(wellFormed.map((line, index) => [index, line]))("row %i round-trips byte for byte", (_index, line) => {
    expect(joinRow(splitRow(line))).toBe(line);
  });

  it("knows exactly which rows the table itself has malformed, so a repair is deliberate", () => {
    const broken = rows.filter(line => joinRow(splitRow(line)) !== line).map(line => parseRow(line).id);
    expect(broken).toEqual(MALFORMED);
  });

  it("reads the id of every row and a full date everywhere except the one row that carries a month", () => {
    for (const line of rows) expectDecisionId(parseRow(line).id);
    const shortDates = rows.filter(line => !/^\d{4}-\d{2}-\d{2}$/.test(parseRow(line).date)).map(line => parseRow(line).id);
    // D-004 says "2026-10". Recorded here so the move repairs it rather than inheriting it silently.
    expect(shortDates).toEqual(["D-004"]);
  });

  it("keeps a pipe inside a code span in one cell", () => {
    expect(splitRow("| D-999 | 2026-12-22 | a `x | y` b | c | d | e |")).toEqual(["D-999", "2026-12-22", "a `x | y` b", "c", "d", "e"]);
  });
});
